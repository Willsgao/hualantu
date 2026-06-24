/**
 * Chat 路由 —— 两轮需求对齐 + 蓝图生成
 *
 * Round 1: POST /api/chat          → 产品需求诊断（产品角度提问）
 * Round 2: POST /api/sessions/:id/confirm → 产品确认 → 技术偏好推荐
 * Round 3: POST /api/sessions/:id/generate → 蓝图生成（技术偏好仅影响排序）
 */

const { Router } = require('express');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const { setupSSE } = require('../utils/sse');
const {
  createSession, addMessage, getSession, getSessionMessages,
  updateSessionTitle, saveBlueprint, matchBlueprints,
  saveCheckpoint, getSessionCheckpoints,
} = require('../db/queries');
const PipelineEngine = require('../engine/pipeline');
const { diagnoseRequirements, confirmRequirements, analyzeRequirement } = require('../engine/stages/requirement');
const { searchProjects } = require('../engine/stages/project-search');
const { breakDownModules } = require('../engine/stages/module-break');
const { selectPackages } = require('../engine/stages/package-select');
const { composeBlueprint } = require('../engine/stages/blueprint');
const { optimizeBlueprint } = require('../engine/stages/optimize');
const { reviewBlueprint } = require('../engine/stages/review');
const TokenTracker = require('../engine/utils/token-tracker');

const router = Router();
const activePipelines = new Map();

router.post('/abort', (req, res) => {
  const { sessionId } = req.body;
  if (sessionId && activePipelines.has(sessionId)) {
    activePipelines.get(sessionId).abort();
    activePipelines.delete(sessionId);
  }
  res.json({ success: true });
});

// ═══════════════════════════════════════════════════════
// Round 1: 产品需求诊断
// ═══════════════════════════════════════════════════════
router.post('/', async (req, res) => {
  const { sessionId: existingId, message, constraints, skipDiagnosis } = req.body;

  if (!message || message.trim().length === 0) {
    return res.status(400).json({ error: '请描述你的项目需求' });
  }
  if (message.length > 5000) {
    return res.status(400).json({ error: '需求描述不能超过 5000 字' });
  }

  const shouldSkip = skipDiagnosis ||
    /^(随便推荐|你决定|直接推荐|我不确定|没想好|推荐一下|给个方案|帮我选|直接生成)/.test(message.trim());

  let sid = existingId;
  if (!sid) { sid = uuidv4(); createSession(sid, message.slice(0, 40)); }
  else { if (!getSession(sid)) { sid = uuidv4(); createSession(sid, message.slice(0, 40)); } }

  addMessage(sid, 'user', message, 'message', constraints ? { constraints } : null);

  const sse = setupSSE(res);
  let acc = '';

  const onProgress = (d) => sse.send({ type: 'status', ...d });
  const onContent = (c) => { if (c) { acc += c; sse.send({ type: 'content', content: acc }); } };

  try {
    if (shouldSkip) {
      onProgress({ stage: 'analysis', content: '直接为你分析需求...' });
      const r = await analyzeRequirement({ message, constraints }, { emitContent: onContent, emitStatus: onProgress });
      if (r.title) updateSessionTitle(sid, r.title);
      addMessage(sid, 'assistant', acc, 'blueprint');
      sse.done({ sessionId: sid, readyForBlueprint: true });
    } else {
      onProgress({ stage: 'product_diagnosis', content: '正在从产品角度分析需求...' });
      const diag = await diagnoseRequirements({ message, constraints }, { emitContent: onContent, emitStatus: onProgress });

      if (diag.title && diag.title !== '新蓝图') updateSessionTitle(sid, diag.title);

      addMessage(sid, 'assistant', acc, 'message', {
        productQuestions: diag.productQuestions || [],
        productClear: diag.productClear,
        title: diag.title,
      });

      if (diag.productClear) {
        // 产品需求已清晰，直接进入技术偏好阶段
        logger.info(`[ROUTE] productClear=true, sending done (no questions needed)`);
        sse.done({ sessionId: sid, productClear: true, readyForBlueprint: false });
      } else {
        // 让用户回答产品问题
        logger.info(`[ROUTE] Sending product_questions: ${diag.productQuestions.length} questions, understanding=${(diag.understanding||'').slice(0,40)}`);
      sse.send({
        type: 'product_questions',
        sessionId: sid,
        questions: diag.productQuestions,
        understanding: diag.understanding,
      });
        sse.done({ sessionId: sid, productClear: false, questionsCount: diag.productQuestions.length });
      }
    }
  } catch (err) {
    logger.error(`Diagnosis failed: ${err.message}`);
    sse.error(err.message || '诊断失败');
  }
});

// ═══════════════════════════════════════════════════════
// Round 2: 产品确认 + 技术偏好推荐
// ═══════════════════════════════════════════════════════
router.post('/:sessionId/confirm', async (req, res) => {
  const { sessionId } = req.params;
  const { answers } = req.body; // [{ question, answer }]

  if (!answers || answers.length === 0) {
    return res.status(400).json({ error: '请回答产品问题' });
  }

  const session = getSession(sessionId);
  if (!session) return res.status(404).json({ error: '会话不存在' });

  const messages = getSessionMessages(sessionId);
  // 优先找带 productQuestions 的诊断消息，其次找 productClear 标记的，兜底用最后一条 assistant 消息
  const diagMsg = messages.find((m) => {
    try {
      const meta = JSON.parse(m.metadata || '{}');
      return (meta.productQuestions || []).length > 0 || meta.productClear === true;
    } catch { return false; }
  }) || messages.filter((m) => m.role === 'assistant').pop();
  const diagnosisAnalysis = diagMsg ? diagMsg.content : '';
  const origMsg = messages.find((m) => m.role === 'user' && m.type === 'message');
  const originalMessage = origMsg ? origMsg.content : '';

  // 保存用户产品回答（兼容多选 selectedOptions + selectedLabels）
  const answerText = answers.map((a, i) => {
    let ans = a.customAnswer || '';
    if (!ans && a.selectedOptions && a.selectedOptions.length > 0) {
      ans = a.selectedOptions.map((v, j) => `${v}. ${a.selectedLabels?.[j] || ''}`).join('；');
    }
    if (!ans) ans = a.selectedOption ? `${a.selectedOption}. ${a.selectedLabel}` : (a.selectedLabel || a.answer || '不确定');
    return `Q${i + 1}: ${a.question}\nA: ${ans}`;
  }).join('\n\n');
  addMessage(sessionId, 'user', answerText, 'product_answer', { productAnswers: answers });

  const sse = setupSSE(res);
  let acc = '';

  const onProgress = (d) => sse.send({ type: 'status', ...d });
  const onContent = (c) => { if (c) { acc += c; sse.send({ type: 'content', content: acc }); } };

  try {
    const conf = await confirmRequirements(
      { message: originalMessage, diagnosisAnalysis, productAnswers: answers },
      { emitContent: onContent, emitStatus: onProgress }
    );

    if (conf.title) updateSessionTitle(sessionId, conf.title);

    addMessage(sessionId, 'assistant', acc, 'message', {
      techPreferences: conf.techPreferences || [],
      title: conf.title,
    });

    // 发送技术偏好卡片
    sse.send({
      type: 'tech_preferences',
      sessionId,
      techPreferences: conf.techPreferences || [],
      note: '以下技术偏好是推荐建议，不会限制开源项目的搜索范围。系统会广撒网搜索所有技术栈的方案，并在结果中标注与你的偏好匹配度。',
    });

    sse.done({ sessionId, readyForBlueprint: true, techPrefsCount: (conf.techPreferences || []).length });
  } catch (err) {
    logger.error(`Confirm failed: ${err.message}`);
    sse.error(err.message || '确认失败');
  }
});

// ═══════════════════════════════════════════════════════
// Round 3: 蓝图生成（技术偏好仅影响排序）
// ═══════════════════════════════════════════════════════
router.post('/:sessionId/generate', async (req, res) => {
  const { sessionId } = req.params;
  const { techPreferences } = req.body; // 用户在卡片中调整后的技术偏好

  const session = getSession(sessionId);
  if (!session) return res.status(404).json({ error: '会话不存在' });

  const messages = getSessionMessages(sessionId);
  const userMsg = messages.find((m) => m.role === 'user' && m.type === 'message');
  const allAssistant = messages.filter((m) => m.role === 'assistant').map((m) => m.content).join('\n\n');

  let constraints = null;
  try { constraints = JSON.parse(userMsg?.metadata || '{}').constraints; } catch {}

  // 技术偏好传给搜索阶段（用于排序权重，不是过滤条件）
  const effectivePrefs = techPreferences ||
    (() => {
      try {
        const meta = JSON.parse(messages.find((m) => JSON.parse(m.metadata || '{}').techPreferences)?.metadata || '{}');
        return meta.techPreferences || [];
      } catch { return []; }
    })();

  const sse = setupSSE(res);
  let initialAcc = allAssistant.length > 0 ? allAssistant + '\n\n---\n\n' : '';
  let acc = initialAcc;

  // 📊 Token 消耗追踪
  const tokenTracker = new TokenTracker({ sessionId, budget: 200000 });
  let tokenLastSent = 0;
  function emitToken(force) {
    const used = tokenTracker.totalInput + tokenTracker.totalOutput;
    if (!force && used - tokenLastSent < 300) return; // 每 300 tokens 才推一次
    tokenLastSent = used;
    sse.send({ type: 'token', ...tokenTracker.getSummary() });
  }

  const onProgress = (d) => {
    // 阶段切换时估算当前输入 token
    if (d.stage && d.stage !== tokenTracker._lastStage) {
      tokenTracker._lastStage = d.stage;
      // 估算输入：当前 acc 内容 ≈ prompt 累加量
      const estInput = TokenTracker.estimateOutputTokens(acc);
      tokenTracker.totalInput = estInput;
    }
    sse.send({ type: 'status', ...d });
  };
  // 🔑 关键优化：只发送增量 delta，避免 O(n²) 内存爆炸
  let deltaSent = false;
  const onContent = (c) => {
    if (!c) return;
    acc += c;
    if (!deltaSent) {
      deltaSent = true;
      sse.send({ type: 'content', content: acc });
    } else {
      sse.send({ type: 'content', content: c, append: true });
    }
    // 实时估算输出 token 消耗并推送
    tokenTracker.totalOutput = TokenTracker.estimateOutputTokens(acc);
    tokenTracker.callCount = Math.max(1, Math.ceil(acc.length / 400));
    emitToken(false);
  };

  try {
    // 🔑 断点续传：加载历史缓存
    const cachedCheckpoints = getSessionCheckpoints(sessionId);
    const ctx = {
      sessionId,
      message: userMsg ? userMsg.content : '',
      constraints,
      requirementAnalysis: allAssistant,
      title: session.title,
      searchKeywords: extractKeywords(allAssistant),
      techPreferences: effectivePrefs,
      isAnalyzed: true,
    };
    // 将缓存的阶段结果注入上下文（_checkpoint_ 前缀会被 Pipeline 识别）
    for (const cp of cachedCheckpoints) {
      ctx[`_checkpoint_${cp.stageName}`] = { result: cp.result, contentSnapshot: cp.contentSnapshot };
    }
    if (cachedCheckpoints.length > 0) {
      logger.info(`[Generate] Loaded ${cachedCheckpoints.length} cached checkpoints for session ${sessionId}`);
    }

    const pipeline = new PipelineEngine(
      [
        // 🔀 并行组：项目搜索 + 模块拆分 同时进行（互不依赖）
        {
          name: 'parallel-search-break',
          label: '并行分析（搜索 + 拆分）',
          parallel: true,
          stages: [
            {
              name: 'project-search',
              label: '搜索开源项目',
              execute: searchProjects,
            },
            {
              name: 'module-break',
              label: '模块拆分',
              execute: breakDownModules,
            },
          ],
        },
        // 📦 选包（依赖项目搜索结果 + 模块列表）
        {
          name: 'package-select',
          label: '包选型',
          condition: (c) => !c.reuseRecommended,
          execute: selectPackages,
        },
        // 📐 蓝图合成
        {
          name: 'blueprint',
          label: '蓝图合成',
          execute: composeBlueprint,
        },
        // 🔍 自动审查（借鉴 Understand-Anything 的 graph-reviewer）
        {
          name: 'review',
          label: '蓝图审查',
          execute: reviewBlueprint,
          // 只在未复用项目时审查（复用项目已有答案）
          condition: (c) => !c.reuseRecommended,
        },
      ],
      { onProgress, onContent,
        // 💾 断点持久化回调：每个阶段完成后自动保存到 DB
        onCheckpoint: (stageName, result, contentSnapshot) => {
          saveCheckpoint(sessionId, stageName, result, contentSnapshot);
        },
      }
    );

    Object.assign(pipeline.context, ctx);
    activePipelines.set(sessionId, pipeline);

    const result = await pipeline.execute();
    activePipelines.delete(sessionId);

    try {
      const blueprintPackages = (result.selectedPackages || []).map((p) => p.recommended).filter(Boolean);
      const techLayers = (result.selectedPackages || []).map((p) => p.module).filter(Boolean);
      const pkgNames = blueprintPackages.map((p) => p.name).filter(Boolean);
      const keywords = extractBlueprintKeywords(acc, ctx, techLayers, pkgNames);
      const tags = extractBlueprintTags(ctx, techLayers, result);

      saveBlueprint(sessionId, {
        title: ctx.title || '新蓝图',
        techStack: (result.selectedPackages || []).map((p) => ({
          layer: p.module,
          choice: p.recommended?.name,
          healthScore: p.recommended?.healthScore,
        })),
        packages: blueprintPackages,
        rawMarkdown: acc,
        keywords,
        tags,
      });
    } catch (e) { logger.warn(`Save blueprint failed: ${e.message}`); }

    if (acc) addMessage(sessionId, 'assistant', acc, 'blueprint');
    emitToken(true);  // 最终 token 统计
    sse.done({ sessionId });
  } catch (err) {
    logger.error(`Generate failed: ${err.message}`);
    activePipelines.delete(sessionId);
    sse.error(err.message || '蓝图生成失败');
  }
});

// ═══════════════════════════════════════════════════════
// Round 4: 蓝图对比优化
// ═══════════════════════════════════════════════════════
router.post('/:sessionId/optimize', async (req, res) => {
  const { sessionId } = req.params;
  const { references } = req.body; // [{ type: 'github', url: '...' }, { type: 'text', content: '...' }]

  if (!references || references.length === 0) {
    return res.status(400).json({ error: '请提供参考信息（GitHub 链接或文本描述）' });
  }

  const session = getSession(sessionId);
  if (!session) return res.status(404).json({ error: '会话不存在' });

  // 分类参考信息
  const githubUrls = [];
  const textRefs = [];
  for (const ref of references) {
    if (ref.type === 'github' && ref.url) {
      githubUrls.push(ref.url);
    } else if (ref.type === 'text' && ref.content) {
      textRefs.push(ref.content);
    }
  }

  if (githubUrls.length === 0 && textRefs.length === 0) {
    return res.status(400).json({ error: '参考信息为空，请提供有效的 GitHub 链接或文本描述' });
  }

  // 获取当前蓝图内容
  const messages = getSessionMessages(sessionId);
  const blueprintMsg = messages.filter((m) => m.type === 'blueprint').pop();
  const currentBlueprint = blueprintMsg ? blueprintMsg.content : '';

  // 获取之前的优化记录
  const optimizeMsgs = messages.filter((m) => m.type === 'optimization').map((m) => {
    try {
      return JSON.parse(m.metadata || '{}');
    } catch {
      return null;
    }
  }).filter(Boolean);

  const sse = setupSSE(res);
  let acc = '';

  const onProgress = (d) => sse.send({ type: 'status', ...d });
  let optDeltaSent = false;
  const onContent = (c) => {
    if (!c) return;
    acc += c;
    if (!optDeltaSent) {
      optDeltaSent = true;
      sse.send({ type: 'content', content: acc });
    } else {
      sse.send({ type: 'content', content: c, append: true });
    }
  };

  // 保存用户输入
  const refSummary = [
    ...githubUrls.map((u) => `🔗 ${u}`),
    ...textRefs.map((t) => `💬 ${t.slice(0, 100)}${t.length > 100 ? '...' : ''}`),
  ].join('\n');
  addMessage(sessionId, 'user', refSummary, 'optimize_request', { references });

  try {
    onProgress({ stage: 'optimize', content: '正在收集参考信息...' });

    const ctx = {
      sessionId,
      currentBlueprint,
      githubUrls,
      textRefs,
      previousOptimizations: optimizeMsgs,
    };

    const result = await optimizeBlueprint(ctx, { emitContent: onContent, emitStatus: onProgress });

    // 保存优化结果
    if (acc) {
      addMessage(sessionId, 'assistant', acc, 'optimization', {
        githubRefs: (result.githubRefs || []).map((r) => ({
          url: r.url, owner: r.owner, repo: r.repo, stars: r.stars, language: r.language,
        })),
        textRefs,
      });
    }

    sse.done({ sessionId, optimized: true });
  } catch (err) {
    logger.error(`Optimize failed: ${err.message}`);
    sse.error(err.message || '优化失败');
  }
});

// ═══════════════════════════════════════════════════════
// Round 5: 蓝图库匹配 —— 查找相似的历史蓝图
// ═══════════════════════════════════════════════════════
router.post('/match', async (req, res) => {
  const { description } = req.body;
  if (!description || description.trim().length === 0) {
    return res.json({ matches: [] });
  }

  const keywords = extractKeywords(description);
  const matches = matchBlueprints(keywords);

  res.json({
    matches: matches.map((m) => ({
      sessionId: m.sessionId,
      title: m.title,
      score: m.score,
      techStack: m.techStack,
      summary: m.summary,
      keywords: m.keywords,
      createdAt: m.createdAt,
    })),
    inputKeywords: keywords,
  });
});

// ═══════════════════════════════════════════════════════
// Round 6: 用户反馈
// ═══════════════════════════════════════════════════════
router.post('/feedback', async (req, res) => {
  const { sessionId, rating } = req.body;
  if (!sessionId || !rating) {
    return res.status(400).json({ error: '缺少必要参数' });
  }

  try {
    const { saveFeedback } = require('../db/queries');
    saveFeedback(sessionId, rating);
    logger.info(`Feedback received: session=${sessionId}, rating=${rating}`);
    res.json({ success: true });
  } catch (err) {
    logger.error(`Feedback save failed: ${err.message}`);
    res.status(500).json({ error: '反馈保存失败' });
  }
});

/**
 * 从蓝图内容中提取持久化关键词（空间分隔，用于匹配）
 */
function extractBlueprintKeywords(rawMarkdown, ctx, techLayers, pkgNames) {
  const kw = new Set();

  // 从 Markdown 内容提取
  const text = (rawMarkdown || '').toLowerCase();
  const patternWords = [
    'react', 'vue', 'svelte', 'angular', 'next', 'nuxt', 'remix',
    'express', 'fastify', 'koa', 'nestjs', 'django', 'flask', 'fastapi',
    'spring', 'gin', 'echo', 'actix', 'axum', 'rails', 'laravel',
    'postgresql', 'mysql', 'mongodb', 'redis', 'sqlite', 'supabase', 'firebase',
    'docker', 'kubernetes', 'aws', 'gcp', 'azure', 'serverless',
    'graphql', 'rest', 'grpc', 'websocket', 'sse', 'mqtt',
    'typescript', 'python', 'go', 'rust', 'java', 'kotlin', 'swift',
    'tailwind', 'bootstrap', 'material', 'antd', 'chakra',
    'prisma', 'typeorm', 'drizzle', 'sequelize', 'knex',
    'jest', 'vitest', 'pytest', 'playwright', 'cypress',
    'spa', 'ssr', 'ssg', 'csr', '微服务', '单体', '事件驱动',
    'auth', 'rbac', 'oauth', 'jwt', 'session',
    'realtime', '协作', '离线', 'pwa', '桌面端', '移动端',
    'ai', 'llm', 'rag', '向量', 'embedding', 'chat',
    '日志', '监控', '告警', 'tracing', 'observability',
    '消息队列', 'kafka', 'rabbitmq', 'redis', 'pubsub',
    '爬虫', '数据分析', 'etl', 'pipeline', 'workflow',
    '编辑器', '白板', '画布', '文档', '表格',
    '电商', '支付', '订单', '库存', 'cms',
  ];
  for (const w of patternWords) {
    if (text.includes(w)) kw.add(w);
  }

  // 从技术分层提取
  for (const layer of (techLayers || [])) {
    const l = layer.toLowerCase();
    kw.add(l);
    // 拆分层级关键词
    l.split(/[\s\-_/]+/).forEach((part) => { if (part.length > 1) kw.add(part); });
  }

  // 从包名提取
  for (const pkg of (pkgNames || [])) {
    const p = pkg.toLowerCase();
    kw.add(p);
    // 拆分包名中的关键词
    p.split(/[\s\-_/@]+/).filter((s) => s.length > 2).forEach((s) => kw.add(s));
  }

  // 从用户原始描述提取
  if (ctx && ctx.message) {
    const msgLower = ctx.message.toLowerCase();
    extractKeywords(ctx.message).forEach((k) => kw.add(k.toLowerCase()));
  }

  return [...kw].slice(0, 30).join(' ');
}

/**
 * 提取蓝图分类标签（逗号分隔，方便浏览）
 */
function extractBlueprintTags(ctx, techLayers, result) {
  const tags = new Set();

  // 项目类型标签
  const text = (ctx.message || '').toLowerCase() + (ctx.requirementAnalysis || '').toLowerCase();
  const typeMap = {
    '协作': 'collaboration', '白板': 'whiteboard', '聊天': 'chat',
    'auth': 'authentication', '认证': 'authentication', '登录': 'authentication',
    'api': 'api', '爬虫': 'crawler', '监控': 'monitoring', '日志': 'logging',
    'dashboard': 'dashboard', '管理': 'admin', '后台': 'admin',
    'ai': 'ai', 'llm': 'ai', 'rag': 'ai', 'chatbot': 'ai',
    '电商': 'ecommerce', '商城': 'ecommerce', '支付': 'payment',
    '编辑器': 'editor', '文档': 'document', '表格': 'spreadsheet',
    '游戏': 'game', '视频': 'video', '直播': 'streaming',
    '微服务': 'microservices', 'pipeline': 'data-pipeline', 'etl': 'data-pipeline',
    '移动端': 'mobile', '桌面端': 'desktop', 'cli': 'cli',
    'cms': 'cms', 'blog': 'blog', '社交': 'social',
    'pwa': 'pwa', '离线': 'offline', 'realtime': 'realtime',
  };
  for (const [cn, en] of Object.entries(typeMap)) {
    if (text.includes(cn) || text.includes(en.toLowerCase())) tags.add(en);
  }

  // 技术栈标签
  if (techLayers) {
    const layerText = techLayers.join(' ').toLowerCase();
    if (/frontend|前端|ui|react|vue|svelte|angular/i.test(layerText)) tags.add('frontend');
    if (/backend|后端|server|api|express|django|spring/i.test(layerText)) tags.add('backend');
    if (/database|数据库|postgres|mysql|mongo/i.test(layerText)) tags.add('database');
    if (/mobile|移动|ios|android|flutter|react.native/i.test(layerText)) tags.add('mobile');
    if (/devops|docker|k8s|kubernetes|ci.cd|部署/i.test(layerText)) tags.add('devops');
    if (/ai|ml|llm|模型|训练/i.test(layerText)) tags.add('ai-ml');
  }

  if (tags.size === 0) tags.add('general');
  return [...tags].join(',');
}

function extractKeywords(text) {
  const t = text.toLowerCase();
  const kw = [];
  const words = ['协作','whiteboard','chat','auth','database','api','爬虫','dashboard',
    'pdf','video','game','编辑器','电商','cms','rag','llm','ai','日志','监控','微服务','搜索'];
  for (const w of words) { if (t.includes(w) && kw.length < 5) kw.push(w); }
  if (kw.length === 0) kw.push(text.slice(0, 20));
  return [...new Set(kw)].slice(0, 5);
}

module.exports = router;
