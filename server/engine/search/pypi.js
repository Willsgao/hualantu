/**
 * PyPI 搜索封装
 * 用于第二层搜索：按模块选取最优 Python 包
 */

const logger = require('../../utils/logger');

const PYPI_API = 'https://pypi.org/pypi';

/**
 * 搜索 PyPI 包（通过 PyPI 的 Simple API + 语义关联搜索）
 * @param {string} keyword - 搜索关键词
 * @param {Object} options - { size? }
 * @returns {Array} 包列表
 */
async function searchPackages(keyword, options = {}) {
  const size = options.size || 15;
  const url = `https://pypi.org/search/?q=${encodeURIComponent(keyword)}`;

  logger.info(`PyPI search: "${keyword}"`);

  try {
    // PyPI 没有官方 JSON 搜索 API，使用 Warehouse 的 JSON 接口
    const resp = await fetch(url, {
      headers: { 'Accept': 'application/json' },
    });
    if (!resp.ok) throw new Error(`PyPI ${resp.status}`);
    const text = await resp.text();
    
    // 从 HTML 页面解析搜索结果（降级方案）
    // Warehouse 新版支持 ?format=json 但未必所有实例都支持
    // 先尝试正则提取，再降级到有限结果
    let packages = [];
    const nameRegex = /<span class="package-snippet__name">([^<]+)<\/span>/g;
    const verRegex = /<span class="package-snippet__version">([^<]+)<\/span>/g;
    const descRegex = /<p class="package-snippet__description">([^<]+)<\/p>/g;
    
    const names = [...text.matchAll(nameRegex)].map(m => m[1].trim());
    const versions = [...text.matchAll(verRegex)].map(m => m[1].trim());
    const descriptions = [...text.matchAll(descRegex)].map(m => m[1].trim());
    
    const count = Math.min(Math.min(names.length, versions.length, descriptions.length), size);
    for (let i = 0; i < count; i++) {
      packages.push({
        name: names[i],
        version: versions[i],
        description: descriptions[i],
        npmUrl: `https://pypi.org/project/${names[i]}`,
        repoUrl: null,
        downloads: 0,
        keywords: [],
        publisher: '',
        score: Math.max(0.1, (count - i) / count),
        searchScore: (count - i) / count,
        ecosystem: 'pypi',
      });
    }

    if (packages.length === 0) {
      // 彻底降级：使用太少的备选结果
      packages = await fallbackSearch(keyword, size);
    }

    return packages;
  } catch (err) {
    logger.error(`PyPI search failed: ${err.message}`);
    return await fallbackSearch(keyword, size);
  }
}

/**
 * 降级搜索：使用 pip 已知的常用包名模式
 */
async function fallbackSearch(keyword, size) {
  const results = [];
  // 构建候选包名
  const candidates = [
    keyword,
    keyword.replace(/[^a-zA-Z0-9-]/g, '-'),
    `python-${keyword}`,
    `${keyword}-python`,
    `py${keyword}`,
    `${keyword}-cli`,
  ];

  for (const name of candidates.slice(0, 3)) {
    try {
      const info = await getPackageInfo(name);
      if (info) {
        results.push({
          name: info.name,
          version: info.version,
          description: info.description,
          npmUrl: `https://pypi.org/project/${info.name}`,
          repoUrl: null,
          downloads: 0,
          keywords: info.keywords || [],
          publisher: info.maintainers?.[0] || '',
          score: 0.5,
          searchScore: 0.5,
          ecosystem: 'pypi',
        });
      }
    } catch {
      // 忽略不存在的候选
    }
  }

  return results.slice(0, size);
}

/**
 * 获取 PyPI 包详细信息
 */
async function getPackageInfo(pkgName) {
  const url = `${PYPI_API}/${encodeURIComponent(pkgName)}/json`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const data = await resp.json();
    const info = data.info || {};

    return {
      name: info.name,
      description: info.summary || info.description,
      version: info.version,
      license: info.license || 'unknown',
      repository: info.project_urls?.['Source'] || info.project_urls?.['Repository'] || info.project_urls?.['Homepage'] || null,
      homepage: info.home_page || info.project_urls?.['Homepage'] || null,
      keywords: (info.keywords || '').split(/[\s,]+/).filter(Boolean),
      maintainers: [info.author, info.maintainer].filter(Boolean),
      time: {},
    };
  } catch (err) {
    logger.warn(`Failed to fetch PyPI info for ${pkgName}: ${err.message}`);
    return null;
  }
}

/**
 * 获取包下载统计
 */
async function getDownloadStats(pkgName, period = 'last-month') {
  const url = `https://pypistats.org/api/packages/${encodeURIComponent(pkgName)}/recent?period=${period}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return 0;
    const data = await resp.json();
    return data.data?.last_month || 0;
  } catch {
    return 0;
  }
}

/**
 * 从 PyPI 信息提取 GitHub 仓库
 */
function extractGitHubRepo(pkgInfo) {
  if (!pkgInfo?.repository) return null;
  const repo = pkgInfo.repository;
  if (!repo) return null;
  
  const url = typeof repo === 'string' ? repo : '';
  const match = url.match(/github\.com[:\/]([^\/]+)\/([^\/\s]+)/);
  return match ? { owner: match[1], repo: match[2].replace(/\.git$/, '') } : null;
}

module.exports = {
  searchPackages,
  getPackageInfo,
  getDownloadStats,
  extractGitHubRepo,
};
