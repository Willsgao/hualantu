/**
 * Stage 5: 蓝图合成
 *
 * 将前面所有阶段的结果合成为完整的 Markdown 技术蓝图文档
 * 包含：系统架构设计、开发路线图、风险分析
 */

const logger = require('../../utils/logger');

const SYSTEM_PROMPT = '你是一个资深技术架构师。请根据前面的分析结果，生成项目的系统架构设计、开发路线图和风险分析。\n\n' +
'请按以下结构输出（Markdown 格式，直接写内容不要重复标题）：\n\n' +
'## 5. 系统架构设计\n\n' +
'### 5.1 架构概览\n\n' +
'用文字描述系统架构：\n' +
'- 整体架构风格（如 SPA + RESTful API、微服务、Serverless 等）\n' +
'- 前端架构层次\n' +
'- 后端架构层次\n' +
'- 数据流设计\n' +
'- 部署架构建议\n\n' +
'### 5.2 架构图 (Mermaid)\n\n' +
'请用 ```mermaid 代码块输出 C4 Container 级别的架构图：\n\n' +
'```mermaid\n' +
'C4Context\n' +
'  title 系统架构图\n' +
'  Person(user, "用户", "最终用户")\n' +
'  System_Boundary(app, "应用系统") {\n' +
'    Container(web, "Web 前端", "React/Vue", "用户界面")\n' +
'    Container(api, "API 服务", "Node.js/Python", "业务逻辑")\n' +
'    ContainerDb(db, "数据库", "PostgreSQL/MySQL", "持久化存储")\n' +
'  }\n' +
'  Rel(user, web, "访问", "HTTPS")\n' +
'  Rel(web, api, "调用", "REST/GraphQL")\n' +
'  Rel(api, db, "读写", "SQL")\n' +
'```\n\n' +
'生成规则：\n' +
'- 使用中文标注节点名称\n' +
'- 包含关键子系统和外部服务\n' +
'- 正确使用 C4Context 语法（Person/System/System_Ext/Container/ContainerDb/Rel/System_Boundary/Enterprise_Boundary）\n' +
'- 关系标签简洁清晰\n\n' +
'## 6. 开发路线图\n\n' +
'| 阶段 | 目标 | 预估周期 | 关键交付物 |\n' +
'|------|------|---------|-----------|\n' +
'| Phase 1: MVP | ... | ... | ... |\n' +
'| Phase 2: 核心功能 | ... | ... | ... |\n' +
'| Phase 3: 完善 | ... | ... | ... |\n' +
'| Phase 4: 优化 | ... | ... | ... |\n\n' +
'## 7. 风险与注意事项\n\n' +
'| 风险 | 严重程度 | 缓解策略 |\n' +
'|------|---------|---------|\n' +
'| ... | 🔴高 / 🟡中 / 🟢低 | ... |\n\n' +
'## 8. 总结\n\n' +
'简要总结技术方案的核心决策和下一步行动。';

/**
 * 合成最终蓝图
 */
async function composeBlueprint(ctx, { emitContent, emitStatus }) {
  const { createProvider } = require('../../llm/provider');
  const llm = createProvider();

  emitStatus({ content: '正在生成架构设计和路线图...' });
  emitContent('\n\n---\n\n');

  // 构建蓝图合成的上下文
  const context = buildBlueprintContext(ctx);

  await llm.chatStream(
    [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: context },
    ],
    {
      temperature: 0.5,
      maxTokens: 3072,
      onChunk: (delta, full) => {
        emitContent(delta);
      },
    }
  );

  // 输出完成标识
  emitContent('\n\n---\n\n> ✅ 技术蓝图生成完毕。可点击上方按钮复制或导出为 Markdown 文件。\n');

  logger.info(`Blueprint composed for session: ${ctx.sessionId}`);

  return {
    blueprintDone: true,
    completedAt: new Date().toISOString(),
  };
}

/**
 * 构建蓝图合成的上下文摘要
 */
function buildBlueprintContext(ctx) {
  const parts = [];

  // 需求分析
  if (ctx.requirementAnalysis) {
    parts.push(`## 需求分析摘要\n${ctx.requirementAnalysis.slice(0, 1500)}`);
  }

  // 约束条件
  if (ctx.constraints) {
    parts.push('\n## 技术约束\n' + Object.entries(ctx.constraints)
      .filter(([, v]) => v)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join('\n'));
  }

  // 模块选型结果
  if (ctx.selectedPackages && ctx.selectedPackages.length > 0) {
    parts.push('\n## 已选型模块清单\n');
    for (const item of ctx.selectedPackages) {
      const rec = item.recommended;
      parts.push(`- ${item.module}: **${rec.name}** (健康度: ${rec.healthScore}, Stars: ${rec.stars})`);
    }
  }

  // 项目复用情况
  if (ctx.reuseRecommended) {
    parts.push(`\n## 复用方案\n推荐复用 ${ctx.bestMatch?.name || '已选项目'} (适配度: ${ctx.bestMatch?.fitness || 0}%)`);
  }

  return parts.join('\n');
}

module.exports = { composeBlueprint };
