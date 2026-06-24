/**
 * Stage 7: Review Agent —— 蓝图生成后自动验证
 *
 * 借鉴 Understand-Anything 的 graph-reviewer 思路：
 * 自动检查生成的蓝图是否存在依赖冲突、License风险、版本过期等问题
 * 确定性检查为主，只在模糊判断时调用 LLM
 */

const logger = require('../../utils/logger');

/** 已知的依赖冲突对 */
const KNOWN_CONFLICTS = [
  ['react', 'preact'],
  ['vue', 'react'],
  ['angular', 'react'],
  ['express', 'koa'],
  ['mongodb', 'postgresql'],
  ['prisma', 'typeorm'],
  ['redux', 'mobx'],
  ['moment', 'dayjs'],
  ['lodash', 'underscore'],
  ['axios', 'got'],
  ['jest', 'mocha'],
  ['npm', 'yarn'],
  ['webpack', 'vite'],
  ['tailwindcss', 'bootstrap'],
];

/** 高风险 License */
const RISKY_LICENSES = ['GPL-3.0', 'AGPL-3.0', 'CC-BY-NC', 'BUSL-1.1'];
const SAFE_LICENSES = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Unlicense'];

/**
 * 执行蓝图验证
 */
async function reviewBlueprint(ctx, { emitContent, emitStatus }) {
  emitStatus({ content: '🔍 正在验证蓝图...' });
  emitContent('\n\n---\n\n## 🔍 蓝图自动审查\n\n');

  const issues = [];
  const warnings = [];
  const info = [];

  const pkgList = ctx.selectedPackages || [];
  const modules = ctx.modules || [];

  // ─── 1. 依赖冲突检查 ───
  emitStatus({ content: '检查依赖冲突...' });
  const deps = pkgList.map(p => (p.recommended || p).name?.toLowerCase()).filter(Boolean);
  for (const [a, b] of KNOWN_CONFLICTS) {
    if (deps.includes(a) && deps.includes(b)) {
      issues.push({
        type: 'conflict',
        severity: 'high',
        message: `检测到冲突依赖：\`${a}\` 与 \`${b}\` 通常不应同时使用`,
        suggestion: `建议只保留其中一个，移除 \`${b}\``,
      });
    }
  }

  // ─── 2. License 风险检查 ───
  emitStatus({ content: '检查许可证风险...' });
  for (const p of pkgList) {
    const rec = p.recommended || p;
    const name = rec.name;
    const license = (rec.license || '').toUpperCase();
    if (!license || license === 'UNKNOWN') continue;

    if (RISKY_LICENSES.some(l => license.includes(l))) {
      warnings.push({
        type: 'license',
        severity: 'medium',
        message: `\`${name}\` 使用 ${license} 许可证，商业项目需谨慎`,
        suggestion: `如用于商业项目，请确认 ${license} 条款是否兼容，或寻找 MIT/Apache-2.0 替代方案`,
      });
    }
  }

  // ─── 3. 版本活性检查 ───
  emitStatus({ content: '检查包活跃度...' });
  const now = Date.now();
  for (const p of pkgList) {
    const rec = p.recommended || p;
    const score = rec.healthScore || 0;
    const name = rec.name;

    if (score < 30) {
      warnings.push({
        type: 'health',
        severity: 'medium',
        message: `\`${name}\` 健康度偏低 (${score}/100)，可能已经不活跃`,
        suggestion: `建议确认为什么评分低，考虑是否有更活跃的替代方案`,
      });
    }

    if (rec.lowConfidence) {
      warnings.push({
        type: 'confidence',
        severity: 'low',
        message: `\`${name}\` 的评估数据不完整（低置信度）`,
        suggestion: `建议手动验证该包的活跃度和社区支持情况`,
      });
    }
  }

  // ─── 4. 模块覆盖度检查 ───
  emitStatus({ content: '检查模块完整性...' });
  const coveredModules = new Set(pkgList.map(p => p.module?.toLowerCase()).filter(Boolean));
  const criticalModules = modules.filter(m => m.priority === 'critical');
  for (const mod of criticalModules) {
    if (!coveredModules.has(mod.name.toLowerCase())) {
      warnings.push({
        type: 'coverage',
        severity: 'medium',
        message: `关键模块 "${mod.name}" 未被包选型覆盖`,
        suggestion: `建议为 "${mod.name}" 增加包搜索或手动指定方案`,
      });
    }
  }

  // ─── 5. 架构单点故障检查 ───
  emitStatus({ content: '检查架构风险...' });
  const hasAuth = deps.some(d => /auth|passport|nextauth|clerk/.test(d));
  const hasDB = deps.some(d => /postgres|mysql|mongo|prisma|typeorm|sequelize|drizzle/.test(d));
  const hasCache = deps.some(d => /redis|memory|cache/.test(d));
  const hasQueue = deps.some(d => /queue|kafka|rabbit|bull|bee/.test(d));

  if (hasDB && !hasCache) {
    info.push({
      type: 'architecture',
      severity: 'low',
      message: '有数据库但未选择缓存方案，高并发场景可能成为瓶颈',
      suggestion: '建议添加 Redis 或内存缓存层',
    });
  }

  // ─── 6. 输出结果 ───
  if (issues.length === 0 && warnings.length === 0 && info.length === 0) {
    emitContent('> ✅ 自动审查通过，未发现明显问题。\n\n');
    return {
      reviewDone: true,
      reviewIssues: 0,
      reviewWarnings: 0,
    };
  }

  // 按严重程度输出
  if (issues.length > 0) {
    emitContent('### 🔴 严重问题\n\n');
    for (const item of issues) {
      emitContent(`- **${item.message}**\n`);
      emitContent(`  → ${item.suggestion}\n`);
    }
    emitContent('\n');
  }

  if (warnings.length > 0) {
    emitContent('### 🟡 警告\n\n');
    for (const item of warnings) {
      emitContent(`- **${item.message}**\n`);
      emitContent(`  → ${item.suggestion}\n`);
    }
    emitContent('\n');
  }

  if (info.length > 0) {
    emitContent('### 🔵 优化建议\n\n');
    for (const item of info) {
      emitContent(`- **${item.message}**\n`);
      emitContent(`  → ${item.suggestion}\n`);
    }
    emitContent('\n');
  }

  emitContent(`> 📊 审查完成：${issues.length} 个严重问题，${warnings.length} 个警告，${info.length} 个建议\n\n`);

  logger.info(`Review: ${issues.length} issues, ${warnings.length} warnings, ${info.length} info`);

  return {
    reviewDone: true,
    reviewIssues: issues.length,
    reviewWarnings: warnings.length,
    reviewResults: { issues, warnings, info },
  };
}

module.exports = { reviewBlueprint, KNOWN_CONFLICTS, RISKY_LICENSES };
