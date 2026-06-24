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

  // 📊 确定性评估替代 LLM 调用（减少 Token 消耗，提高稳定性）
  emitStatus({ content: '正在评估项目适配度（确定性分析）...' });

  try {
    const top3 = topRepos.slice(0, 3);
    const evaluation = evaluateProjectsDeterministic(top3, message, ctx.techPreferences || []);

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
 * 🧬 确定性项目评估（借鉴 Understand-Anything 确定性解析理念）
 * 完全基于规则打分，零 LLM 调用，响应即时且稳定
 */
function evaluateProjectsDeterministic(projects, userMessage, techPrefs = []) {
  const userWords = extractMeaningfulWords(userMessage);

  return projects.map((p) => {
    const desc = (p.description || '').toLowerCase();
    const topics = (p.topics || []).map(t => t.toLowerCase()).join(' ');
    const lang = (p.language || '').toLowerCase();
    const fullText = `${desc} ${topics} ${lang} ${p.fullName.toLowerCase()}`;

    let keywordScore = 0;
    for (const word of userWords) {
      if (fullText.includes(word)) keywordScore += word.length > 3 ? 7 : 4;
    }
    keywordScore = Math.min(35, keywordScore);

    const stars = p.stars || 0;
    let starScore = stars > 10000 ? 25 : stars > 5000 ? 22 : stars > 1000 ? 18 : stars > 500 ? 15 : stars > 100 ? 12 : stars > 50 ? 8 : 4;

    const prefBoost = computePrefBoost(p, techPrefs);
    const prefScore = Math.round(prefBoost * 25);

    const lic = (p.license || '').toUpperCase();
    let licenseScore = 10;
    if (lic.includes('GPL') && !lic.includes('LGPL')) licenseScore = 3;
    else if (lic.includes('AGPL')) licenseScore = 1;
    else if (lic.includes('BUSL')) licenseScore = 4;
    else if (!lic || lic === 'UNKNOWN') licenseScore = 6;

    let activityScore = 0;
    if (p.updatedAt) {
      const daysAgo = (Date.now() - new Date(p.updatedAt).getTime()) / 86400000;
      activityScore = daysAgo < 30 ? 5 : daysAgo < 90 ? 4 : daysAgo < 180 ? 3 : daysAgo < 365 ? 2 : 1;
    }

    const fitness = Math.min(100, keywordScore + starScore + prefScore + licenseScore + activityScore);

    const reasonParts = [];
    if (keywordScore >= 20) reasonParts.push('与需求关键词高度匹配');
    else if (keywordScore >= 10) reasonParts.push('与需求部分匹配');
    if (stars > 1000) reasonParts.push(`高活跃度(⭐${stars})`);
    if (prefScore >= 15) reasonParts.push('与技术偏好吻合');
    if (licenseScore <= 4) reasonParts.push('License需注意');

    return {
      name: p.fullName,
      url: p.url,
      fitness,
      reason: reasonParts.length > 0 ? reasonParts.join('，') : `综合评分${fitness}分`,
      adaptation: fitness >= 80 ? '可直接复用或轻微定制' : fitness >= 60 ? '需中等程度改造适配' : '差异较大，仅作参考',
    };
  }).sort((a, b) => b.fitness - a.fitness);
}

/** 提取有意义关键词（过滤停用词） */
function extractMeaningfulWords(text) {
  if (!text) return [];
  const stop = new Set(['the','and','for','that','this','with','from','have','will','your','what','when','where','which','would','could','should','about','need','want','like','make','just','also','very','much','many','一个','这个','那个','什么','怎么','为什么','可以','需要','能够','应该','不要','已经','没有','不是','就是','还是','或者','这个','这些','那些','很多','每个','所有']);
  const words = new Set();
  (text.toLowerCase().match(/[a-z]{3,}/g) || []).forEach(w => { if (!stop.has(w)) words.add(w); });
  (text.toLowerCase().match(/[\u4e00-\u9fff]{2,4}/g) || []).forEach(w => { if (!stop.has(w)) words.add(w); });
  return [...words].slice(0, 12);
}

/** 计算技术偏好匹配分 */
function computePrefBoost(repo, techPrefs) {
  let score = 0;
  if (!techPrefs || techPrefs.length === 0) return 0;
  const fullText = `${(repo.language||'').toLowerCase()} ${(repo.topics||[]).map(t=>t.toLowerCase()).join(' ')} ${(repo.description||'').toLowerCase()}`;
  for (const pref of techPrefs) {
    for (const opt of (pref.options || [])) {
      const terms = (opt.label || '').toLowerCase().split(/[\s\+\/]+/);
      if (terms.some(t => fullText.includes(t) && t.length > 2)) {
        score += pref.importance === 'critical' ? 0.35 : pref.importance === 'high' ? 0.2 : 0.1;
        break;
      }
    }
  }
  return Math.min(1, score);
}

module.exports = { searchProjects, evaluateProjectsDeterministic, extractMeaningfulWords };
