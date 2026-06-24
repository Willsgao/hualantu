/**
 * Stage 0: 两轮需求对齐
 *
 * Round 1: 产品需求诊断 —— 只问"做什么、给谁用、多大规模"
 * Round 2: 技术偏好 —— 基于已确认的产品需求，推荐技术方案（非硬性过滤）
 *
 * 设计原则：
 * 1. 产品先行，技术后置 —— 先搞清楚产品再谈用什么技术
 * 2. 技术偏好 ≠ 过滤条件 —— 搜索阶段不按技术栈过滤，只影响排序权重
 * 3. 默认接受推荐 —— 减少决策负担，一键确认即可
 */

const logger = require('../../utils/logger');

// ═══════════════════════════════════════════════════════
// Round 1: 产品需求诊断
// ═══════════════════════════════════════════════════════

const PRODUCT_DIAGNOSIS_PROMPT = `你是产品分析师。用2-3句话概括用户的产品创意：这是什么、给谁用、解决什么问题。如果用户已提供约束一并列出。只输出 ## 📋 产品理解 和内容，不要输出其他部分。`;

const PRODUCT_QUESTIONS_PROMPT = `基于以下产品分析，输出需要澄清的关键产品问题。只输出一个 JSON 数组（不要 markdown 包裹）：

[{"domain":"用户与场景","question":"具体问题？","options":[{"value":"A","label":"选项1≤15字"},{"value":"B","label":"选项2≤15字"},{"value":"C","label":"选项3≤15字"},{"value":"D","label":"我不确定，请系统推断"}],"recommended":"A"}]

规则：
- 最多4个维度：用户与场景、功能与边界、规模与性能、交付约束
- 每个维度1个问题，3-4个选项
- D选项固定为"我不确定，请系统推断"
- recommended 推荐最佳选项字母
- 已清晰的维度跳过不输出
- 只问产品问题，不涉及技术选型
- 只输出JSON数组`;

// ═══════════════════════════════════════════════════════
// Round 2: 技术偏好推荐
// ═══════════════════════════════════════════════════════

const TECH_PREFERENCE_PROMPT = `你是一个资深技术架构师。根据已确认的产品需求，推荐技术偏好方案。

输出严格的 JSON 数组，不要 markdown 包裹：

[
  {
    "id": "唯一标识（英文）",
    "category": "技术领域名称",
    "description": "基于产品需求的一句话技术选型说明",
    "importance": "critical | high | medium",
    "note": "这个选择为什么适合该产品（联系具体需求）",
    "options": [
      { "label": "具体方案", "recommended": true, "reason": "推荐理由" },
      { "label": "备选方案", "recommended": false, "reason": "备选理由" }
    ]
  }
]

规则：
- 识别 6-10 个关键技术领域
- 每个选项必须联系产品需求给出理由（如"你的白板需要高频实时同步，所以推荐 CRDT 方案"）
- 推荐项必须有一个 recommended: true
- importance: critical=核心架构 / high=影响效率 / medium=可选优化
- 选项必须是具体、真实存在的技术方案
- 只输出 JSON`;

// ═══════════════════════════════════════════════════════
// 导出函数
// ═══════════════════════════════════════════════════════

/**
 * Round 1: 产品需求诊断
 * - 流式展示产品理解分析
 * - 提取产品层面问题
 * - 不涉及技术选型
 */
async function diagnoseRequirements(ctx, { emitContent, emitStatus }) {
  const { message, constraints } = ctx;
  const { createProvider } = require('../../llm/provider');
  const llm = createProvider();

  let constraintDesc = '';
  if (constraints) {
    const c = constraints;
    const parts = [];
    if (c.techPreference) parts.push(`偏好方向: ${c.techPreference}`);
    if (c.language) parts.push(`倾向语言: ${c.language}`);
    if (c.timeline) parts.push(`开发周期: ${c.timeline}`);
    if (c.teamSize) parts.push(`团队: ${c.teamSize}`);
    if (c.platform) parts.push(`平台: ${c.platform}`);
    if (c.budget) parts.push(`预算: ${c.budget}`);
    if (c.notes) parts.push(`补充: ${c.notes}`);
    if (parts.length > 0) constraintDesc = '\n## 已有约束\n' + parts.join('\n');
  }

  emitStatus({ content: '🔍 正在从产品角度分析需求...' });

  // Step 1: 流式输出产品理解
  let analysis = '';
  await llm.chatStream(
    [
      { role: 'system', content: PRODUCT_DIAGNOSIS_PROMPT },
      {
        role: 'user',
        content: `用户想做的产品：\n\n${message}\n${constraintDesc}\n\n请从产品角度分析。`,
      },
    ],
    {
      temperature: 0.4,
      maxTokens: 400,
      onChunk: (delta) => {
        analysis += delta;
        emitContent(delta);
      },
    }
  );

  // 提取理解文本和标题
  const understanding = analysis.replace(/^##\s*📋\s*产品理解\s*/i, '').trim();
  const title = understanding.slice(0, 80) || message.slice(0, 40);

  // Step 2: JSON 方式获取产品问题（不再解析 Markdown）
  emitStatus({ content: '🔍 正在生成产品问题...' });
  let productQuestions = [];
  let productClear = false;

  try {
    const questionsResult = await llm.chatJSON(
      [
        { role: 'system', content: PRODUCT_QUESTIONS_PROMPT },
        {
          role: 'user',
          content: `产品需求：${message}\n\n产品理解：${understanding}`,
        },
      ],
      { temperature: 0.3, maxTokens: 1024 }
    );

    if (Array.isArray(questionsResult) && questionsResult.length > 0) {
      productQuestions = questionsResult.filter(
        (q) => q.domain && q.question && q.options && q.options.length >= 2
      );
    } else if (questionsResult && questionsResult.parseError) {
      logger.warn(`Questions JSON parse failed, using text result`);
    }
  } catch (err) {
    logger.warn(`Questions generation failed: ${err.message}`);
  }

  productClear = productQuestions.length === 0;

  // 将问题追加到分析文本（用于显示）
  if (productQuestions.length > 0) {
    analysis += '\n\n## ⚠️ 需要澄清的产品问题\n';
    for (const q of productQuestions) {
      analysis += `\n### ${q.domain}\n${q.question}\n`;
      for (const opt of q.options) {
        const rec = q.recommended === opt.value ? ` [推荐：${opt.value}]` : '';
        analysis += `- ${opt.value}. ${opt.label}${rec}\n`;
      }
    }
  } else {
    analysis += '\n\n信息已足够清晰，无需追问。';
  }

  logger.info(
    `Product diagnosis: ${productClear ? 'CLEAR' : 'QUESTIONS'} → ${productQuestions.length} qs (JSON mode)`
  );

  return {
    diagnosisAnalysis: analysis,
    understanding,
    productQuestions,
    productClear,
    title,
    isAnalyzed: true,
  };
}

/**
 * Round 2: 技术偏好对齐
 * - 基于已确认的产品需求
 * - 生成技术偏好 JSON
 * - 附带"不限制搜索"的说明
 */
async function confirmRequirements(ctx, { emitContent, emitStatus }) {
  const { message, diagnosisAnalysis, productAnswers } = ctx;
  const { createProvider } = require('../../llm/provider');
  const llm = createProvider();

  emitStatus({ content: '📊 基于产品需求，推荐技术偏好...' });

  // 构建产品确认上下文（兼容单选和多选格式）
  const answerText = (productAnswers || [])
    .map((a, i) => {
      let ans = '';
      if (a.customAnswer) {
        ans = a.customAnswer;
      } else if (a.selectedOptions && a.selectedOptions.length > 0) {
        // 多选格式
        ans = a.selectedOptions.map((v, j) => `${v}. ${a.selectedLabels?.[j] || ''}`).join('；');
      } else if (a.selectedLabel) {
        ans = a.selectedOption ? `${a.selectedOption}. ${a.selectedLabel}` : a.selectedLabel;
      } else {
        ans = a.answer || '不确定';
      }
      return `Q${i + 1}: ${a.question}\nA: ${ans}`;
    })
    .join('\n\n');

  // 生成确认摘要
  let confirmation = '';
  await llm.chatStream(
    [
      {
        role: 'system',
        content: `你是技术架构师。根据已确认的产品需求，生成简短确认摘要。

输出 Markdown：
## ✅ 需求确认
### 产品定义
一句话 + 核心功能摘要。

### 关键指标
(用户量/性能/数据规模等客观数据)

### 下一步
"下面将基于你的产品需求，给出技术偏好推荐。注意这些偏好是建议而非限制，搜索阶段不会过滤其他方案。"
末尾写 PRODUCT_CONFIRMED。`,
      },
      {
        role: 'user',
        content: `原始需求：${message}\n\n诊断分析：${diagnosisAnalysis}\n\n用户对产品问题的回答：${answerText}`,
      },
    ],
    {
      temperature: 0.4,
      maxTokens: 500,
      onChunk: (delta) => {
        confirmation += delta;
        emitContent(delta);
      },
    }
  );

  // 生成技术偏好
  emitStatus({ content: '⚙️ 正在推荐技术方案...' });

  let techPreferences = [];
  try {
    const techResult = await llm.chatJSON(
      [
        { role: 'system', content: TECH_PREFERENCE_PROMPT },
        {
          role: 'user',
          content: [
            `产品需求：${message}`,
            `产品诊断：${diagnosisAnalysis}`,
            `用户确认：${answerText}`,
            '',
            '请基于以上产品需求，推荐技术偏好方案。',
          ].join('\n'),
        },
      ],
      { temperature: 0.3, maxTokens: 2048 }
    );

    if (techResult.parseError) {
      techPreferences = getFallbackTechPrefs(message);
    } else if (Array.isArray(techResult)) {
      techPreferences = techResult.filter(
        (d) => d.category && d.options && d.options.length >= 2
      );
    } else {
      techPreferences = getFallbackTechPrefs(message);
    }
  } catch (err) {
    logger.warn(`Tech preference generation failed: ${err.message}`);
    techPreferences = getFallbackTechPrefs(message);
  }

  const titleMatch = confirmation.match(/###\s*产品定义\s*\n(.+)/);
  const title = titleMatch ? titleMatch[1].trim().slice(0, 80) : ctx.title;

  logger.info(
    `Tech alignment: ${techPreferences.length} preferences → "${title}"`
  );

  return {
    requirementAnalysis: ctx.diagnosisAnalysis + '\n\n' + confirmation,
    confirmationSummary: confirmation,
    techPreferences,
    title,
    readyForBlueprint: true,
    isAnalyzed: true,
  };
}

/**
 * 跳过诊断：直接分析需求
 */
async function analyzeRequirement(ctx, { emitContent, emitStatus }) {
  const { message, constraints } = ctx;
  const { createProvider } = require('../../llm/provider');
  const llm = createProvider();

  let constraintDesc = '';
  if (constraints) {
    const c = constraints;
    const parts = [];
    if (c.techPreference) parts.push(`技术偏好: ${c.techPreference}`);
    if (c.language) parts.push(`语言: ${c.language}`);
    if (others(c)) parts.push(constraintBits(c));
    if (parts.length > 0) constraintDesc = '\n## 约束\n' + parts.join('\n');
  }

  emitStatus({ content: '正在分析需求...' });

  let analysis = '';
  await llm.chatStream(
    [
      {
        role: 'system',
        content: `你是技术架构师。输出 Markdown 需求分析：项目概述、功能拆解、非功能性需求、技术关键点、约束汇总。精炼。`,
      },
      { role: 'user', content: `需求：${message}${constraintDesc}` },
    ],
    {
      temperature: 0.5,
      onChunk: (delta) => {
        analysis += delta;
        emitContent(delta);
      },
    }
  );

  return {
    title: message.slice(0, 40),
    requirementAnalysis: analysis,
    searchKeywords: extractKeywords(message, analysis),
    isAnalyzed: true,
  };
}

// ═══════════════════════════════════════════════════════
// 辅助函数
// ═══════════════════════════════════════════════════════

function extractKeywords(message, analysis) {
  const text = (message + ' ' + (analysis || '')).toLowerCase();
  const kw = [];
  const words = ['协作','whiteboard','chat','auth','database','api','爬虫','dashboard',
    'pdf','video','game','编辑器','电商','cms','rag','llm','ai','日志','监控','微服务','搜索'];
  for (const w of words) {
    if (text.includes(w) && kw.length < 5) kw.push(w);
  }
  if (kw.length === 0) kw.push(message.slice(0, 20).replace(/[^a-zA-Z\u4e00-\u9fa5]/g, ' '));
  return [...new Set(kw)].slice(0, 5);
}

function others(c) {
  return c.timeline || c.teamSize || c.platform || c.budget || c.notes;
}

function constraintBits(c) {
  const parts = [];
  if (c.timeline) parts.push(`周期: ${c.timeline}`);
  if (c.teamSize) parts.push(`团队: ${c.teamSize}`);
  if (c.platform) parts.push(`平台: ${c.platform}`);
  if (c.budget) parts.push(`预算: ${c.budget}`);
  return parts.join(' / ');
}

function getFallbackTechPrefs(message) {
  const t = message.toLowerCase();
  const hasFrontend = !t.includes('后端') && !t.includes('api') && !t.includes('服务');
  const hasBackend = t.includes('后端') || t.includes('api') || t.includes('服务') || t.includes('数据库');
  const hasAI = t.includes('ai') || t.includes('llm') || t.includes('大模型') || t.includes('rag');

  const prefs = [];

  if (hasFrontend || (!hasBackend && !hasAI)) {
    prefs.push({
      id: 'ui_framework', category: '前端框架',
      description: '选择前端UI框架',
      importance: 'critical',
      note: '基于产品类型推荐',
      options: [
        { label: 'React + Vite', recommended: true, reason: '生态最大' },
        { label: 'Vue 3 + Vite', recommended: false, reason: '易上手' },
      ],
    });
    prefs.push({
      id: 'state', category: '状态管理',
      description: '前端状态管理方案',
      importance: 'high',
      note: '根据应用复杂度选择',
      options: [
        { label: 'Zustand', recommended: true, reason: '轻量简洁' },
        { label: 'Redux Toolkit', recommended: false, reason: '大型应用' },
      ],
    });
  }

  if (hasBackend || (!hasFrontend && !hasAI)) {
    prefs.push({
      id: 'backend', category: '后端框架',
      description: '后端服务框架',
      importance: 'critical',
      note: '基于产品规模和性能需求推荐',
      options: [
        { label: 'Express.js', recommended: true, reason: '通用灵活' },
        { label: 'Fastify', recommended: false, reason: '高性能' },
        { label: 'NestJS', recommended: false, reason: '企业级' },
      ],
    });
    prefs.push({
      id: 'database', category: '数据库',
      description: '主数据存储',
      importance: 'critical',
      note: '根据数据模型特点推荐',
      options: [
        { label: 'PostgreSQL', recommended: true, reason: '功能全面' },
        { label: 'SQLite', recommended: false, reason: '轻量' },
      ],
    });
  }

  if (hasAI) {
    prefs.push({
      id: 'llm', category: 'LLM',
      description: '大模型接入方案',
      importance: 'critical',
      note: '根据成本和质量需求推荐',
      options: [
        { label: 'OpenAI API', recommended: true, reason: '质量最好' },
        { label: 'DeepSeek API', recommended: false, reason: '性价比高' },
      ],
    });
    prefs.push({
      id: 'vector_db', category: '向量数据库',
      description: '向量存储',
      importance: 'high',
      note: '根据数据规模推荐',
      options: [
        { label: 'Chroma', recommended: true, reason: '轻量' },
        { label: 'Milvus', recommended: false, reason: '大规模' },
      ],
    });
  }

  prefs.push({
    id: 'deploy', category: '部署',
    description: '部署方案',
    importance: 'high',
    note: '根据团队能力和成本推荐',
    options: [
      { label: 'Docker + VPS', recommended: true, reason: '灵活可控' },
      { label: 'Vercel/Railway', recommended: false, reason: '零运维' },
    ],
  });

  return prefs;
}

module.exports = { diagnoseRequirements, confirmRequirements, analyzeRequirement };
