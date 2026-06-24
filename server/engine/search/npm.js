/**
 * npm Registry 搜索封装
 * 用于第二层搜索：按模块选取最优包
 */

const logger = require('../../utils/logger');

const NPM_REGISTRY = 'https://registry.npmjs.org';
const NPM_API = 'https://api.npmjs.org';

/**
 * 搜索 npm 包
 * @param {string} keyword - 搜索关键词
 * @param {Object} options - { size? }
 * @returns {Array} 包列表
 */
async function searchPackages(keyword, options = {}) {
  const size = options.size || 15;
  const url = `${NPM_REGISTRY}/-/v1/search?text=${encodeURIComponent(keyword)}&size=${size}&popularity=1.0&quality=0.5&maintenance=0.5`;

  logger.info(`npm search: "${keyword}"`);

  try {
    const resp = await fetch(url, {
      headers: { 'Accept': 'application/json' },
    });
    if (!resp.ok) throw new Error(`npm registry ${resp.status}`);
    const data = await resp.json();
    const objects = data.objects || [];

    return objects.map(obj => {
      const pkg = obj.package || {};
      return {
        name: pkg.name,
        version: pkg.version,
        description: pkg.description,
        npmUrl: pkg.links?.npm || `https://www.npmjs.com/package/${pkg.name}`,
        repoUrl: pkg.links?.repository || null,
        downloads: obj.downloads?.weekly || 0,
        keywords: pkg.keywords || [],
        publisher: pkg.publisher?.username || '',
        score: obj.score?.final || 0,
        searchScore: obj.searchScore || 0,
      };
    });
  } catch (err) {
    logger.error(`npm search failed: ${err.message}`);
    return [];
  }
}

/**
 * 获取 npm 包详细信息
 */
async function getPackageInfo(pkgName) {
  const url = `${NPM_REGISTRY}/${encodeURIComponent(pkgName)}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const data = await resp.json();

    // 获取最新版本号
    const versions = Object.keys(data.versions || {});
    const latestVer = data['dist-tags']?.latest || versions[versions.length - 1] || 'unknown';
    const latestData = data.versions?.[latestVer] || {};

    return {
      name: data.name,
      description: data.description,
      version: latestVer,
      license: latestData.license || data.license || 'unknown',
      repository: latestData.repository || data.repository || null,
      homepage: data.homepage || null,
      keywords: data.keywords || [],
      maintainers: (data.maintainers || []).map(m => m.name),
      time: data.time || {},
    };
  } catch (err) {
    logger.warn(`Failed to fetch npm info for ${pkgName}: ${err.message}`);
    return null;
  }
}

/**
 * 获取包下载统计
 */
async function getDownloadStats(pkgName, period = 'last-month') {
  const url = `https://api.npmjs.org/downloads/point/${period}/${encodeURIComponent(pkgName)}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return 0;
    const data = await resp.json();
    return data.downloads || 0;
  } catch {
    return 0;
  }
}

/**
 * 批量获取包的 GitHub 仓库信息
 * 从 npm 的 repository 字段提取 GitHub owner/repo
 */
function extractGitHubRepo(pkgInfo) {
  if (!pkgInfo?.repository) return null;
  const repo = pkgInfo.repository;
  let url = typeof repo === 'string' ? repo : repo.url || '';
  // 清理各种格式
  url = url.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://');
  const match = url.match(/github\.com[:\/]([^\/]+)\/([^\/\s]+)/);
  return match ? { owner: match[1], repo: match[2].replace(/\.git$/, '') } : null;
}

module.exports = {
  searchPackages,
  getPackageInfo,
  getDownloadStats,
  extractGitHubRepo,
};
