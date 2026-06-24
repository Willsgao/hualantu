/**
 * GitHub API 搜索封装
 * 用于第一层搜索：查找完整的开源项目
 */

const logger = require('../../utils/logger');

const GITHUB_API = 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN || '';

function headers() {
  const h = {
    'Accept': 'application/vnd.github.v3+json',
    'User-Agent': 'hualantu/0.1.0',
  };
  if (TOKEN) h['Authorization'] = `Bearer ${TOKEN}`;
  return h;
}

/**
 * 搜索 GitHub 仓库
 * @param {string} query - 搜索关键词
 * @param {Object} options - { language?, minStars?, sort?, perPage? }
 * @returns {Array} 仓库列表
 */
async function searchRepos(query, options = {}) {
  const {
    language,
    minStars = 50,
    sort = 'stars',
    perPage = 10,
  } = options;

  let q = query;
  if (language) q += ` language:${language}`;
  if (minStars) q += ` stars:>=${minStars}`;

  const url = `${GITHUB_API}/search/repositories?q=${encodeURIComponent(q)}&sort=${sort}&order=desc&per_page=${perPage}`;

  logger.info(`GitHub search: "${q}"`);

  try {
    const resp = await fetch(url, { headers: headers() });
    if (!resp.ok) {
      const remaining = resp.headers.get('x-ratelimit-remaining');
      if (remaining === '0') {
        logger.warn('GitHub API rate limit exceeded');
        return { error: 'rate_limit', items: [] };
      }
      throw new Error(`GitHub API ${resp.status}`);
    }
    const data = await resp.json();

    return {
      total: data.total_count,
      items: (data.items || []).map(repo => ({
        fullName: repo.full_name,
        name: repo.name,
        owner: repo.owner?.login,
        description: repo.description,
        url: repo.html_url,
        stars: repo.stargazers_count,
        forks: repo.forks_count,
        issuesOpen: repo.open_issues_count,
        language: repo.language,
        license: repo.license?.spdx_id || 'unknown',
        topics: repo.topics || [],
        updatedAt: repo.updated_at,
        pushedAt: repo.pushed_at,
        createdAt: repo.created_at,
        defaultBranch: repo.default_branch,
      })),
    };
  } catch (err) {
    logger.error(`GitHub search failed: ${err.message}`);
    return { error: err.message, items: [] };
  }
}

/**
 * 获取仓库 README
 */
async function getReadme(owner, repo) {
  const url = `${GITHUB_API}/repos/${owner}/${repo}/readme`;
  try {
    const resp = await fetch(url, {
      headers: { ...headers(), 'Accept': 'application/vnd.github.v3.raw' },
    });
    if (!resp.ok) return null;
    const text = await resp.text();
    // 截断过长 README（Token 消耗控制）
    return text.slice(0, 8000);
  } catch (err) {
    logger.warn(`Failed to fetch README for ${owner}/${repo}: ${err.message}`);
    return null;
  }
}

/**
 * 获取仓库详情
 */
async function getRepoDetails(owner, repo) {
  const url = `${GITHUB_API}/repos/${owner}/${repo}`;
  try {
    const resp = await fetch(url, { headers: headers() });
    if (!resp.ok) return null;
    const data = await resp.json();
    return {
      fullName: data.full_name,
      description: data.description,
      stars: data.stargazers_count,
      forks: data.forks_count,
      issuesOpen: data.open_issues_count,
      language: data.language,
      license: data.license?.spdx_id || 'unknown',
      updatedAt: data.updated_at,
      pushedAt: data.pushed_at,
      topics: data.topics || [],
    };
  } catch (err) {
    logger.warn(`Failed to fetch repo ${owner}/${repo}: ${err.message}`);
    return null;
  }
}

module.exports = { searchRepos, getReadme, getRepoDetails };
