/**
 * Pipeline Engine - 多智能体 DAG 编排引擎
 *
 * 负责按阶段执行蓝图生成流程，支持：
 * - 条件跳过 (condition)
 * - 动态分支 (next)
 * - 并行组 (parallel: true) —— 借鉴 Understand-Anything 多智能体并行
 * - 进度回调 (onProgress)
 * - 流式内容回调 (onContent)
 * - 上下文传递 (context)
 * - 独立降级 (单个 Agent 失败不影响其他)
 */

const logger = require('../utils/logger');

class PipelineEngine {
  constructor(stages, options = {}) {
    this.stages = stages;
    this.context = {};
    this.options = options;
    this.currentStage = null;
    this.aborted = false;
  }

  abort() {
    this.aborted = true;
  }

  isAborted() {
    return this.aborted;
  }

  async execute() {
    const ctx = this.context;
    const stages = this.stages;
    let idx = 0;

    while (idx < stages.length) {
      if (this.aborted) {
        this._emit('status', { stage: 'aborted', content: '生成已取消' });
        return ctx;
      }

      const stage = stages[idx];

      // ─── 并行组 ───
      if (stage.parallel && Array.isArray(stage.stages)) {
        logger.info(`Pipeline: parallel group at index ${idx}`);
        const allPassed = stage.stages.every(s => !s.condition || s.condition(ctx));
        if (!allPassed) {
          logger.debug(`Pipeline: skip parallel group (condition false)`);
          idx++;
          continue;
        }

        this._emit('status', {
          stage: stage.name,
          label: stage.label || stage.name,
          content: `正在并行执行: ${stage.label || stage.name}...`,
        });

        // 并行执行所有子阶段
        const tasks = stage.stages.map(s => this._executeStage(s, ctx, stage.name));
        const results = await Promise.allSettled(tasks);

        // 合并成功的子阶段结果
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value) {
            Object.assign(ctx, r.value);
          }
        }

        // 动态分支
        if (typeof stage.next === 'function') {
          const nextIdx = stage.next(ctx);
          if (nextIdx !== undefined && nextIdx !== null) { idx = nextIdx; continue; }
        }

        idx++;
        continue;
      }

      // ─── 单阶段执行 ───
      const result = await this._executeStage(stage, ctx, stage.name);
      if (result) {
        Object.assign(ctx, result);
      }

      // ─── 动态分支 ───
      if (typeof stage.next === 'function') {
        const nextIdx = stage.next(ctx);
        if (nextIdx !== undefined && nextIdx !== null) { idx = nextIdx; continue; }
      }

      idx++;
    }

    this._emit('status', { stage: 'done', content: '蓝图生成完成 ✅' });
    return ctx;
  }

  /** 执行单个阶段，独立降级 */
  async _executeStage(stage, ctx, groupLabel) {
    this.currentStage = stage.name;

    if (stage.condition && !stage.condition(ctx)) {
      logger.debug(`Pipeline: skip ${stage.name} (condition false)`);
      return null;
    }

    this._emit('status', {
      stage: stage.name,
      label: stage.label || stage.name,
      content: `正在${stage.label || stage.name}...`,
    });
    logger.info(`Pipeline: start "${stage.name}"`);

    try {
      return await stage.execute(ctx, {
        emitStatus: (s) => this._emit('status', { stage: stage.name, ...s }),
        emitContent: (c) => this._emit('content', c),
        isAborted: () => this.aborted,
      });
    } catch (err) {
      logger.error(`Pipeline stage "${stage.name}" failed: ${err.message}`);
      this._emit('status', {
        stage: stage.name,
        label: stage.label,
        content: `⚠️ ${stage.label || stage.name}出现异常: ${err.message}`,
      });
      return null; // 不中断流程
    }
  }

  _emit(type, data) {
    if (type === 'status' && this.options.onProgress) {
      this.options.onProgress(data);
    }
    if (type === 'content' && this.options.onContent) {
      this.options.onContent(data);
    }
  }
}

module.exports = PipelineEngine;
