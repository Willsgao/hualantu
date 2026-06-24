/**
 * Stage 2: 第一层搜索 —— 搜索完整的开源项目
 *
 * 在 GitHub 上搜索是否有可以直接复用的完整项目
 * 使用 LLM 评估适配度
 */

const logger = require('../../utils/logger');
const { searchRepos, getReadme } = require('../search/github');

/**
 * 执行项目搜索
 */
async function searchProjects(ctx, { emitContent, emitStatus }) {
  const { searchKeywords, message, constraints } = ctx;

  if (!searchKeywords || searchKeywords.length === 0) {
    emitStatus({ content: '无搜索关键词，跳过项目搜索' });
    return { foundProjects: [], reuseRecommended: false };
  }

  emitStatus({ content: '正在搜索开源项目...' });
  emitContent('\n\n---\n\n## 🔍 开源项目搜索结果\n\n');

  const allResults = [];
  const searches = searchKeywords.map(keyword => {
    // 组合多种搜索策略
    const queries = [
      keyword,
      `${keyword} open source`,
      `${keyword} starter`,
      `${keyword} boilerplate`,
    ];
    return Promise.all(queries.map(q => searchRepos(q, { minStars: 50, perPage: 5 })));
  });

  const results = await Promise.all(searches);
  const seen = new Set();

  for (const batch of results) {
    for (const result of batch) {
      if (result.error || !result.items) continue;
      for (const repo of result.items) {
        if (!seen.has(repo.fullName)) {
          seen.add(repo.fullName);
          allResults.push(repo);
        }
      }
    }
  }

  // 去重 + 技术偏好加权排序 + 取 Top 10
  const techPrefs = ctx.techPreferences || [];
  const topRepos = allResults
    .sort((a, b) => {
      // 基数是 Stars 对数（缩小差距）
      const baseA = Math.log10(a.stars + 1);
      const baseB = Math.log10(b.stars + 1);
      // 技术偏好加分（匹配语言/主题等）：最多 +20%
      const boostA = 1 + 0.2 * computePrefBoost(a, techPrefs);
      const boostB = 1 + 0.2 * computePrefBoost(b, techPrefs);
      return (baseB * boostB) - (baseA * boostA);
    })
    .slice(0, 10);

  if (topRepos.length === 0) {
    emitContent('> ⚠️ 未找到高度匹配的开源项目，将进入模块级选型。\n\n');
    return { foundProjects: [], reuseRecommended: false };
  }

  // 展示搜索结果
  emitContent('| 项目 | Stars | 描述 |\n');
  emitContent('|------|-------|------|\n');
  for (const repo of topRepos.slice(0, 8)) {
    const desc = (repo.description || '').replace(/\|/g, '\\|').slice(0, 80);
    emitContent(`| [${repo.fullName}](${repo.url}) | ⭐ ${repo.stars} | ${desc} |\n`);
  }
  emitContent('\n');

  // LLM 评估 Top 3 的适配度
  emitStatus({ content: '正在评估项目适配度...' });

  try {
    const top3 = topRepos.slice(0, 3);
    const evaluation = await evaluateProjectsWithLLM(top3, message, constraints);

    // 判断是否有可复用项目（适配度 ≥ 80%）
    const reusable = evaluation.filter(e => e.fitness >= 80);

    if (reusable.length > 0) {
      const best = reusable[0];
      emitContent(`### ✅ 推荐复用项目\n\n`);
      emitContent(`**${best.name}** — 适配度 **${best.fitness}%**\n\n`);
      emitContent(`- 理由：${best.reason}\n`);
      if (best.adaptation) emitContent(`- 改造建议：${best.adaptation}\n`);
      emitContent(`- 链接：${best.url}\n\n`);

      return {
        foundProjects: topRepos,
        bestMatch: best,
        reuseRecommended: true,
        projectEvaluation: evaluation,
      };
    }

    emitContent('> ℹ️ 候选项目适配度不足（< 80%），将继续进行模块级选型。\n\n');
    return {
      foundProjects: topRepos,
      reuseRecommended: false,
      projectEvaluation: evaluation,
    };

  } catch (err) {
    logger.warn(`Project evaluation failed: ${err.message}`);
    return {
      foundProjects: topRepos,
      reuseRecommended: false,
      evaluationError: err.message,
    };
  }
}

/**
 * LLM 评估项目适配度
 */
async function evaluateProjectsWithLLM(projects, userMessage, constraints) {
  const { createProvider } = require('../../llm/provider');
  const llm = createProvider();

  const projectsDesc = projects.map((p, i) =>
    `${i + 1}. ${p.fullName} (⭐${p.stars})
   - 描述: ${p.description || '无'}
   - 语言: ${p.language || '未知'}
   - License: ${p.license}
   - 最近更新: ${p.updatedAt}`
  ).join('\n\n');

  const constraintsDesc = constraints
    ? Object.entries(constraints).filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join('\n')
    : '无特殊约束';

  const systemPrompt = `你是一个技术评估专家。请评估以下开源项目是否满足用户需求。

对每个项目给出：
- fitness（适配度 0-100）：该项目多大程度上可以直接满足用户需求
- reason：简短推荐理由
- adaptation：如果需要改造，给出改造建议

输出严格的 JSON 数组格式，不要有其他文字：
[{"name": "项目名", "fitness": 85, "reason": "...", "adaptation": "..."}]`;

  const result = await llm.chatJSON([
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: `用户需求：${userMessage}\n\n约束：${constraintsDesc}\n\n候选项目：\n${projectsDesc}`,
    },
  ], { temperature: 0.3 });

  if (result.parseError) {
    logger.warn('LLM evaluation returned unparseable JSON, using heuristic scoring');
    return projects.map(p => ({
      name: p.fullName,
      url: p.url,
      fitness: Math.min(60 + Math.floor(p.stars / 1000), 85),
      reason: `Stars: ${p.stars}, Updated: ${p.updatedAt}`,
      adaptation: '需进一步评估',
    }));
  }

  return Array.isArray(result) ? result.map(r => ({
    ...r,
    url: projects.find(p => p.fullName === r.name)?.url || '',
  })) : [];
}

/**
 * 计算项目与技术偏好的匹配加分（0-1）
 * 仅用于排序加权，不是过滤条件
 */
function computePrefBoost(repo, techPrefs) {
  let score = 0;
  if (!techPrefs || techPrefs.length === 0) return 0;

  const lang = (repo.language || '').toLowerCase();
  const topics = (repo.topics || []).map((t) => t.toLowerCase()).join(' ');
  const desc = (repo.description || '').toLowerCase();
  const fullText = `${lang} ${topics} ${desc}`;

  for (const pref of techPrefs) {
    const labels = (pref.options || []).map((o) => o.label.toLowerCase());
    for (const label of labels) {
      // 检查项目语言、主题、描述是否匹配偏好
      const terms = label.toLowerCase().split(/[\s\+\/]+/);
      const matched = terms.some((term) => fullText.includes(term) && term.length > 2);
      if (matched) {
        score += pref.importance === 'critical' ? 0.35 : pref.importance === 'high' ? 0.2 : 0.1;
        break; // 一个偏好只加一次
      }
    }
  }

  return Math.min(1, score);
}

module.exports = { searchProjects };
