/**
 * Pipeline Engine - DAG 步骤编排引擎
 *
 * 负责按阶段执行蓝图生成流程，支持：
 * - 条件跳过 (condition)
 * - 动态分支 (branch / nextStage)
 * - 进度回调 (onProgress)
 * - 流式内容回调 (onContent)
 * - 上下文传递 (context)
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
      this.currentStage = stage.name;

      // ─── 条件跳过 ───
      if (stage.condition && !stage.condition(ctx)) {
        logger.debug(`Pipeline: skip ${stage.name} (condition false)`);
        idx++;
        continue;
      }

      // ─── 开始阶段 ───
      this._emit('status', {
        stage: stage.name,
        label: stage.label || stage.name,
        content: `正在${stage.label || stage.name}...`,
      });
      logger.info(`Pipeline: start stage "${stage.name}"`);

      try {
        const result = await stage.execute(ctx, {
          emitStatus: (s) => this._emit('status', { stage: stage.name, ...s }),
          emitContent: (c) => this._emit('content', c),
          isAborted: () => this.aborted,
        });

        // 合并结果到上下文
        if (result) {
          Object.assign(ctx, result);
        }
      } catch (err) {
        logger.error(`Pipeline stage "${stage.name}" failed: ${err.message}`);
        this._emit('status', {
          stage: stage.name,
          label: stage.label,
          content: `⚠️ ${stage.label}出现异常: ${err.message}`,
        });
        // 不中断流程，继续下一步（优雅降级）
      }

      // ─── 动态分支 ───
      if (typeof stage.next === 'function') {
        const nextIdx = stage.next(ctx);
        if (nextIdx !== undefined && nextIdx !== null) {
          idx = nextIdx;
          continue;
        }
      }

      idx++;
    }

    this._emit('status', { stage: 'done', content: '蓝图生成完成 ✅' });
    return ctx;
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
