/**
 * Stage 4: 包选型 —— 第二层搜索
 *
 * 为每个模块从 npm 生态搜索并推荐最优包
 * 包含：搜索 → 评估 → 对比 → 推荐
 */

const logger = require('../../utils/logger');
const { searchPackages, getPackageInfo, getDownloadStats, extractGitHubRepo } = require('../search/npm');
const pypi = require('../search/pypi');
const { getRepoDetails } = require('../search/github');
const { getCachedPackage, setCachedPackage } = require('../../db/queries');

/**
 * 为所有模块执行包选型
 */
async function selectPackages(ctx, { emitContent, emitStatus }) {
  const { modules, constraints, techPreferences } = ctx;

  if (!modules || modules.length === 0) {
    return { selectedPackages: [], packageSelectionDone: true };
  }

  emitStatus({ content: '正在为各模块选取最优包...' });
  emitContent('\n\n---\n\n## 📦 依赖包选型\n\n');

  // 只处理 priority 为 critical 和 high 的模块（控制 Token 消耗）
  const priorityModules = modules.filter(m =>
    m.priority === 'critical' || m.priority === 'high'
  );

  const selectedPackages = [];

  // 根据技术偏好和模块类别检测包生态
  const ecosystem = detectEcosystem(ctx.techPreferences, modules);

  for (let i = 0; i < priorityModules.length; i++) {
    const mod = priorityModules[i];
    // 根据模块类型选择搜索生态
    const modEcosystem = getModuleEcosystem(mod, ecosystem);
    emitStatus({ content: `选取模块 [${i + 1}/${priorityModules.length}]: ${mod.name} (${modEcosystem})` });

    const candidates = await searchAndScore(mod, modEcosystem, ctx.techPreferences);
    if (candidates.length > 0) {
      selectedPackages.push({
        module: mod.name,
        category: mod.category,
        ecosystem: modEcosystem,
        candidates,
        recommended: candidates[0],
      });
    }
  }

  // 输出选型结果
  emitContent('| 模块 | 推荐包 | Stars | License | 健康度 | 备选 |\n');
  emitContent('|------|--------|-------|---------|--------|------|\n');
  for (const item of selectedPackages) {
    const rec = item.recommended;
    const alt = item.candidates[1]?.name || '-';
    emitContent(
      `| ${item.module} | **${rec.name}** v${rec.version || '?'} | ⭐ ${rec.stars || '?'} | ${rec.license || '?'} | ${getHealthEmoji(rec.healthScore)} ${rec.healthScore || 0} | ${alt} |\n`
    );
  }
  emitContent('\n');

  // 详细推荐理由
  for (const item of selectedPackages) {
    const rec = item.recommended;
    emitContent(`### ${item.module}: ${rec.name}\n\n`);
    emitContent(`- **推荐理由**: ${rec.reason || '综合评分最高'}\n`);
    if (rec.description) emitContent(`- **简介**: ${rec.description}\n`);
    emitContent(`- **安装**: \`npm install ${rec.name}\`\n\n`);
  }

  logger.info(`Package selection: ${selectedPackages.length} modules`);

  return {
    selectedPackages,
    packageSelectionDone: true,
  };
}

/**
 * 搜索并评分候选包（支持多生态）
 */
async function searchAndScore(module, ecosystem, techPrefs = []) {
  const keywords = module.searchKeywords || [module.name];
  let allCandidates = [];

  // 根据生态选择搜索引擎
  const searcher = ecosystem === 'pypi' ? pypi : { searchPackages, getPackageInfo, extractGitHubRepo };

  // 合并多个关键词的搜索结果
  for (const kw of keywords.slice(0, 2)) {
    const results = await searcher.searchPackages(kw, { size: 5 });
    allCandidates.push(...results);
  }

  // 去重
  const seen = new Set();
  const uniqueCandidates = allCandidates.filter(c => {
    if (seen.has(c.name)) return false;
    seen.add(c.name);
    return true;
  }).slice(0, 8);

  if (uniqueCandidates.length === 0) return [];

  // 为每个候选包获取详细信息并评分
  const scored = [];
  for (const cand of uniqueCandidates.slice(0, 5)) {
    // 检查缓存
    const cached = getCachedPackage(ecosystem, cand.name);
    if (cached && !isCacheExpired(cached.expires_at)) {
      scored.push({
        name: cand.name,
        version: '-',
        description: cand.description,
        npmUrl: cand.npmUrl,
        ecosystem,
        stars: cached.stars,
        healthScore: cached.health_score,
        license: cached.license,
        reason: cached.summary || `得分: ${cached.health_score}`,
        fromCache: true,
      });
      continue;
    }

    try {
      const info = await searcher.getPackageInfo(cand.name);
      if (!info) continue;

      const ghRepo = extractGitHubRepo(info);
      let ghStars = 0;
      let ghIssues = 0;
      let ghUpdated = '';

      if (ghRepo) {
        const details = await getRepoDetails(ghRepo.owner, ghRepo.repo);
        if (details) {
          ghStars = details.stars;
          ghIssues = details.issuesOpen;
          ghUpdated = details.updatedAt;
        }
      }

      const healthScore = calculateHealthScore({
        npmScore: cand.score,
        ghStars,
        ghIssues,
        ghUpdated,
      }, cand, techPrefs);

      // 缓存结果
      setCachedPackage({
        ecosystem,
        pkgName: cand.name,
        ghRepo: ghRepo ? `${ghRepo.owner}/${ghRepo.repo}` : null,
        stars: ghStars,
        issuesOpen: ghIssues,
        lastCommit: ghUpdated,
        license: info.license,
        healthScore,
        summary: `综合健康度 ${healthScore}，Stars ${ghStars}`,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });

      scored.push({
        name: cand.name,
        version: info.version,
        description: cand.description,
        npmUrl: cand.npmUrl,
        ecosystem,
        stars: ghStars,
        healthScore,
        license: info.license,
        reason: `综合健康度 ${healthScore}/100，GitHub Stars: ${ghStars}`,
      });
    } catch (err) {
      logger.warn(`Failed to score ${cand.name}: ${err.message}`);
      scored.push({
        name: cand.name,
        version: '-',
        description: cand.description,
        npmUrl: cand.npmUrl,
        ecosystem,
        stars: 0,
        healthScore: Math.floor(cand.score * 100),
        license: 'unknown',
        reason: `${ecosystem === 'pypi' ? 'PyPI' : 'npm'} 评分: ${Math.floor(cand.score * 100)}`,
        lowConfidence: true,
      });
    }
  }

  return scored.sort((a, b) => b.healthScore - a.healthScore);
}

/**
 * 综合计算健康度分数 (0-100)
 * 基础分 + 技术偏好加分（最多+10）
 */
function calculateHealthScore({ npmScore, ghStars, ghIssues, ghUpdated }, candidate, techPrefs = []) {
  let score = 0;

  // npm 评分 (0-30)
  score += (npmScore || 0) * 30;

  // GitHub Stars (0-25)
  if (ghStars > 10000) score += 25;
  else if (ghStars > 5000) score += 20;
  else if (ghStars > 1000) score += 15;
  else if (ghStars > 100) score += 10;
  else score += 5;

  // Issue 健康度 (0-20)
  if (ghIssues === 0) score += 20;
  else if (ghIssues < 10) score += 18;
  else if (ghIssues < 50) score += 14;
  else if (ghIssues < 100) score += 10;
  else score += 5;

  // 更新活跃度 (0-25)
  if (ghUpdated) {
    const daysAgo = (Date.now() - new Date(ghUpdated).getTime()) / (1000 * 60 * 60 * 24);
    if (daysAgo < 7) score += 25;
    else if (daysAgo < 30) score += 20;
    else if (daysAgo < 90) score += 15;
    else if (daysAgo < 180) score += 10;
    else score += 5;
  } else {
    score += 10;
  }

  // 技术偏好加成 (0-10)
  // 如果候选包匹配用户的技术偏好，额外加分（仅影响排序，不影响过滤）
  if (techPrefs.length > 0 && candidate) {
    const candText = `${candidate.name || ''} ${candidate.description || ''}`.toLowerCase();
    let prefBoost = 0;
    for (const pref of techPrefs) {
      const labels = (pref.options || []).map((o) => o.label.toLowerCase());
      const matched = labels.some((l) => {
        const terms = l.toLowerCase().split(/[\s\+\/]+/);
        return terms.some((t) => candText.includes(t) && t.length > 2);
      });
      if (matched) {
        prefBoost += pref.importance === 'critical' ? 3 : pref.importance === 'high' ? 2 : 1;
      }
    }
    score += Math.min(10, prefBoost);
  }

  return Math.min(100, Math.floor(score));
}

function isCacheExpired(expiresAt) {
  if (!expiresAt) return true;
  return new Date(expiresAt) < new Date();
}

function getHealthEmoji(score) {
  if (score >= 80) return '🟢';
  if (score >= 60) return '🟡';
  if (score >= 40) return '🟠';
  return '🔴';
}

/**
 * 从技术偏好和模块类别检测包生态系统
 */
function detectEcosystem(techPrefs = [], modules = []) {
  // 检查技术偏好中的语言选择
  for (const pref of techPrefs) {
    const prefText = JSON.stringify(pref).toLowerCase();
    if (prefText.includes('python') || prefText.includes('django') || prefText.includes('flask') || prefText.includes('fastapi')) {
      return 'pypi';
    }
  }

  // 检查模块类别
  const categories = modules.map(m => m.category || '').join(' ').toLowerCase();
  if (categories.includes('python') || categories.includes('ml') || categories.includes('ai')) {
    return 'pypi';
  }

  // 检查模块名
  const names = modules.map(m => (m.name || '') + (m.description || '')).join(' ').toLowerCase();
  if (names.includes('python') || names.includes('django') || names.includes('flask')) {
    return 'pypi';
  }

  return 'npm'; // 默认 JavaScript / npm 生态
}

/**
 * 获取特定模块的包生态
 */
function getModuleEcosystem(mod, defaultEcosystem) {
  const text = `${mod.name} ${mod.description || ''} ${(mod.searchKeywords || []).join(' ')}`.toLowerCase();
  
  // 前端/JS 生态模块
  if (/react|vue|angular|svelte|前端|ui|组件|browser|javascript|typescript|node|npm/.test(text)) {
    return 'npm';
  }
  // Python 生态模块
  if (/python|django|flask|fastapi|pytorch|ml|爬虫|数据处理|etl/.test(text)) {
    return 'pypi';
  }

  return defaultEcosystem;
}

module.exports = { selectPackages };
