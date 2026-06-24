/**
 * Stage 3: 模块拆分
 *
 * 将需求分析结果拆分为独立的技术模块
 * 每个模块对应一个技术选型单元
 */

const logger = require('../../utils/logger');

const SYSTEM_PROMPT = `你是一个资深系统架构师。请根据需求分析结果，将项目拆分为独立的技术模块。

每个模块对应一个需要做技术选型的独立单元（如前端框架、状态管理、UI组件库等）。

输出严格的 JSON 数组格式，不要有其他文字：
[
  {
    "name": "模块名称",
    "category": "frontend" | "backend" | "database" | "auth" | "storage" | "api" | "realtime" | "ai" | "devops" | "testing" | "other",
    "description": "该模块的功能描述",
    "searchKeywords": ["npm搜索关键词1", "关键词2"],
    "priority": "critical" | "high" | "medium" | "low",
    "notes": "选型注意事项"
  }
]

规则：
- 每个项目至少拆出 4 个模块，最多 12 个
- 前端项目必含：框架、状态管理、UI组件库、路由、构建工具
- 后端项目必含：Web框架、数据库、认证、API设计
- 全栈项目前后端都要覆盖
- 搜索关键词用英文技术术语（用于npm搜索）`;

async function breakDownModules(ctx, { emitContent, emitStatus }) {
  const { requirementAnalysis, message, constraints } = ctx;
  const { createProvider } = require('../../llm/provider');
  const llm = createProvider();

  emitStatus({ content: '正在拆分技术模块...' });
  emitContent('\n\n---\n\n## 📦 模块拆分\n\n');

  const constraintsDesc = constraints
    ? Object.entries(constraints)
        .filter(([, v]) => v)
        .map(([k, v]) => `- ${k}: ${v}`)
        .join('\n')
    : '';

  const result = await llm.chatJSON([
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `需求分析：\n${requirementAnalysis}\n\n原始需求：${message}\n\n约束：${constraintsDesc}`,
    },
  ], { temperature: 0.3 });

  let modules = [];
  if (result.parseError || !Array.isArray(result)) {
    logger.warn('Module breakdown returned unparseable result, using fallback');
    modules = getFallbackModules(constraints);
  } else {
    modules = result;
  }

  // 输出模块清单
  emitContent('| # | 模块 | 类型 | 优先级 | 搜索关键词 |\n');
  emitContent('|---|------|------|--------|-----------|\n');
  modules.forEach((m, i) => {
    const kw = (m.searchKeywords || []).join(', ');
    emitContent(`| ${i + 1} | ${m.name} | ${m.category} | ${m.priority} | ${kw} |\n`);
  });
  emitContent('\n');

  logger.info(`Module breakdown: ${modules.length} modules`);

  return {
    modules,
    moduleBreakdownDone: true,
  };
}

/**
 * 当 LLM 输出不可用时，使用降级方案
 */
function getFallbackModules(constraints) {
  const tech = constraints?.techPreference || 'fullstack';
  const lang = constraints?.language || 'typescript';

  const frontendModules = [
    { name: '前端框架', category: 'frontend', searchKeywords: ['react', 'vue', 'svelte'], priority: 'critical', notes: '根据团队熟悉度选择' },
    { name: '状态管理', category: 'frontend', searchKeywords: ['state management'], priority: 'high', notes: '轻量优先' },
    { name: 'UI 组件库', category: 'frontend', searchKeywords: ['ui components', 'component library'], priority: 'high', notes: '与前端框架兼容' },
    { name: '路由', category: 'frontend', searchKeywords: ['router'], priority: 'critical', notes: '与前端框架配套' },
    { name: '构建工具', category: 'frontend', searchKeywords: ['build tool', 'bundler'], priority: 'critical', notes: '' },
  ];

  const backendModules = [
    { name: 'Web 框架', category: 'backend', searchKeywords: ['web framework'], priority: 'critical', notes: '' },
    { name: '数据库 ORM', category: 'database', searchKeywords: ['orm', 'database'], priority: 'critical', notes: '' },
    { name: '认证方案', category: 'auth', searchKeywords: ['auth', 'authentication'], priority: 'critical', notes: '' },
    { name: 'API 文档', category: 'api', searchKeywords: ['api documentation', 'swagger'], priority: 'medium', notes: '' },
  ];

  const commonModules = [
    { name: '日志系统', category: 'other', searchKeywords: ['logger', 'logging'], priority: 'medium', notes: '' },
    { name: '测试框架', category: 'testing', searchKeywords: ['test framework', 'testing'], priority: 'high', notes: '' },
    { name: '代码规范', category: 'devops', searchKeywords: ['linter', 'formatter'], priority: 'medium', notes: '' },
  ];

  if (tech === 'frontend') return [...frontendModules, ...commonModules];
  if (tech === 'backend') return [...backendModules, ...commonModules];
  return [...frontendModules, ...backendModules, ...commonModules];
}

module.exports = { breakDownModules };
