const Database = require('better-sqlite3');
const { DB_PATH } = require('./migrate');

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  }
  return db;
}

// ─── Sessions ─────────────────────────────────────────────

function createSession(id, title) {
  const stmt = getDb().prepare(
    'INSERT INTO sessions (id, title) VALUES (?, ?)'
  );
  stmt.run(id, title || '新蓝图');
  return getSession(id);
}

function getSession(id) {
  return getDb().prepare('SELECT * FROM sessions WHERE id = ?').get(id);
}

function listSessions() {
  return getDb().prepare(
    'SELECT * FROM sessions ORDER BY updated_at DESC'
  ).all();
}

function updateSessionTitle(id, title) {
  getDb().prepare(
    "UPDATE sessions SET title = ?, updated_at = datetime('now','localtime') WHERE id = ?"
  ).run(title, id);
}

function touchSession(id) {
  getDb().prepare(
    "UPDATE sessions SET updated_at = datetime('now','localtime') WHERE id = ?"
  ).run(id);
}

function deleteSession(id) {
  getDb().prepare('DELETE FROM sessions WHERE id = ?').run(id);
}

// ─── Messages ─────────────────────────────────────────────

function addMessage(sessionId, role, content, type, metadata) {
  const stmt = getDb().prepare(
    'INSERT INTO messages (session_id, role, type, content, metadata) VALUES (?, ?, ?, ?, ?)'
  );
  const result = stmt.run(sessionId, role, type || 'message', content, metadata ? JSON.stringify(metadata) : null);
  touchSession(sessionId);
  return result.lastInsertRowid;
}

function getSessionMessages(sessionId) {
  return getDb().prepare(
    'SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC'
  ).all(sessionId);
}

// ─── Blueprints ───────────────────────────────────────────

function saveBlueprint(sessionId, blueprint) {
  const stmt = getDb().prepare(
    `INSERT OR REPLACE INTO blueprints (session_id, title, tech_stack, packages, architecture_mermaid, roadmap_json, risks, raw_markdown, keywords, tags)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(
    sessionId,
    blueprint.title || null,
    blueprint.techStack ? JSON.stringify(blueprint.techStack) : null,
    blueprint.packages ? JSON.stringify(blueprint.packages) : null,
    blueprint.architectureMermaid || null,
    blueprint.roadmap ? JSON.stringify(blueprint.roadmap) : null,
    blueprint.risks ? JSON.stringify(blueprint.risks) : null,
    blueprint.rawMarkdown || null,
    blueprint.keywords || null,
    blueprint.tags || null
  );
}

function getBlueprint(sessionId) {
  const row = getDb().prepare('SELECT * FROM blueprints WHERE session_id = ?').get(sessionId);
  if (!row) return null;
  return {
    ...row,
    techStack: row.tech_stack ? JSON.parse(row.tech_stack) : null,
    packages: row.packages ? JSON.parse(row.packages) : null,
    roadmap: row.roadmap_json ? JSON.parse(row.roadmap_json) : null,
    risks: row.risks ? JSON.parse(row.risks) : null,
    architectureMermaid: row.architecture_mermaid,
    keywords: row.keywords || '',
    tags: row.tags || '',
  };
}

/**
 * 列出所有蓝图摘要（不含完整 Markdown，用于匹配列表）
 */
function listBlueprintSummaries() {
  const rows = getDb().prepare(
    `SELECT b.id, b.session_id, b.title, b.tech_stack, b.keywords, b.tags, b.created_at, s.title AS session_title
     FROM blueprints b LEFT JOIN sessions s ON b.session_id = s.id
     WHERE b.raw_markdown IS NOT NULL AND b.raw_markdown != ''
     ORDER BY b.created_at DESC`
  ).all();
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    title: r.title || r.session_title || '未命名',
    techStack: r.tech_stack ? JSON.parse(r.tech_stack) : [],
    keywords: r.keywords || '',
    tags: r.tags || '',
    createdAt: r.created_at,
  }));
}

/**
 * 基于关键词匹配相似蓝图
 * @param {string[]} inputKeywords - 输入描述提取的关键词
 * @param {number} minScore - 最低匹配分（默认15）
 * @param {number} limit - 返回条数（默认3）
 */
function matchBlueprints(inputKeywords, minScore = 15, limit = 3) {
  if (!inputKeywords || inputKeywords.length === 0) return [];

  const rows = getDb().prepare(
    `SELECT b.id, b.session_id, b.title, b.tech_stack, b.packages, b.raw_markdown,
            b.keywords, b.tags, b.created_at, s.title AS session_title
     FROM blueprints b LEFT JOIN sessions s ON b.session_id = s.id
     WHERE b.keywords IS NOT NULL AND b.keywords != ''
       AND b.raw_markdown IS NOT NULL AND b.raw_markdown != ''
     ORDER BY b.created_at DESC`
  ).all();

  const results = [];

  for (const row of rows) {
    const bpKeywords = (row.keywords || '').toLowerCase().split(/\s+/).filter(Boolean);
    const bpTags = (row.tags || '').toLowerCase().split(/\s*,\s*/).filter(Boolean);
    const bpTitle = (row.title || '').toLowerCase();
    const allBpTokens = [...new Set([...bpKeywords, ...bpTags, bpTitle])];

    const inputLower = inputKeywords.map((k) => k.toLowerCase());

    // 计算匹配分：每个输入关键词如果在蓝图中有匹配则得分
    let matched = 0;
    for (const kw of inputLower) {
      if (!kw) continue;
      const found = allBpTokens.some((t) => t.includes(kw) || kw.includes(t));
      if (found) matched++;
    }

    const score = Math.round((matched / inputLower.length) * 100);

    if (score >= minScore) {
      // 截取蓝图前 1000 字符作为摘要
      const summary = (row.raw_markdown || '').slice(0, 1000);
      results.push({
        id: row.id,
        sessionId: row.session_id,
        title: row.title || row.session_title || '未命名',
        techStack: row.tech_stack ? JSON.parse(row.tech_stack) : [],
        packages: row.packages ? JSON.parse(row.packages) : [],
        score,
        summary,
        keywords: row.keywords || '',
        tags: row.tags || '',
        createdAt: row.created_at,
      });
    }
  }

  // 按匹配分降序排列
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}

// ─── Package Cache ────────────────────────────────────────

function getCachedPackage(ecosystem, pkgName) {
  return getDb().prepare(
    'SELECT * FROM pkg_cache WHERE ecosystem = ? AND pkg_name = ?'
  ).get(ecosystem, pkgName);
}

function setCachedPackage(data) {
  const stmt = getDb().prepare(
    `INSERT OR REPLACE INTO pkg_cache
     (ecosystem, pkg_name, gh_repo, stars, issues_open, last_commit, last_release, license, health_score, summary, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(
    data.ecosystem,
    data.pkgName,
    data.ghRepo || null,
    data.stars || 0,
    data.issuesOpen || 0,
    data.lastCommit || null,
    data.lastRelease || null,
    data.license || null,
    data.healthScore || 0,
    data.summary || null,
    data.expiresAt || null
  );
}

// ─── Config ───────────────────────────────────────────────

function getConfig(key) {
  const row = getDb().prepare('SELECT value FROM config WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : null;
}

function setConfig(key, value) {
  getDb().prepare(
    "INSERT OR REPLACE INTO config (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))"
  ).run(key, JSON.stringify(value));
}

function getAllConfig() {
  const rows = getDb().prepare('SELECT key, value FROM config').all();
  const config = {};
  for (const row of rows) {
    config[row.key] = JSON.parse(row.value);
  }
  return config;
}

// ─── Feedback ──────────────────────────────────────────────

function saveFeedback(sessionId, rating) {
  getDb().prepare(
    'INSERT INTO feedback (session_id, rating) VALUES (?, ?)'
  ).run(sessionId, rating);
}

function getFeedbackStats() {
  const stats = getDb().prepare(
    "SELECT rating, COUNT(*) as count FROM feedback GROUP BY rating"
  ).all();
  return stats;
}

// ─── Pipeline Checkpoints (中间产物持久化) ─────────────────

function saveCheckpoint(sessionId, stageName, result, contentSnapshot) {
  // 只保存可 JSON 序列化的字段
  const safe = {};
  for (const [k, v] of Object.entries(result || {})) {
    // 跳过函数、Buffer、Stream 等不可序列化的值
    if (typeof v === 'function' || (v && typeof v === 'object' && v.constructor?.name === 'Buffer')) continue;
    try {
      JSON.stringify(v); // 测试可序列化
      safe[k] = v;
    } catch { /* skip unserializable */ }
  }

  getDb().prepare(
    `INSERT OR REPLACE INTO pipeline_checkpoints
     (session_id, stage_name, result_json, content_snapshot, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    sessionId,
    stageName,
    JSON.stringify(safe),
    contentSnapshot || null,
    new Date(Date.now() + 30 * 60 * 1000).toISOString() // 30 分钟过期
  );
}

function getCheckpoint(sessionId, stageName) {
  const row = getDb().prepare(
    `SELECT * FROM pipeline_checkpoints
     WHERE session_id = ? AND stage_name = ?
       AND (expires_at IS NULL OR expires_at > datetime('now','localtime'))`
  ).get(sessionId, stageName);

  if (!row) return null;
  return {
    stageName: row.stage_name,
    result: JSON.parse(row.result_json),
    contentSnapshot: row.content_snapshot,
    createdAt: row.created_at,
  };
}

function getSessionCheckpoints(sessionId) {
  const rows = getDb().prepare(
    `SELECT stage_name, result_json, content_snapshot, created_at FROM pipeline_checkpoints
     WHERE session_id = ? AND (expires_at IS NULL OR expires_at > datetime('now','localtime'))
     ORDER BY created_at ASC`
  ).all(sessionId);

  return rows.map(r => ({
    stageName: r.stage_name,
    result: JSON.parse(r.result_json),
    contentSnapshot: r.content_snapshot,
    createdAt: r.created_at,
  }));
}

function clearSessionCheckpoints(sessionId) {
  getDb().prepare('DELETE FROM pipeline_checkpoints WHERE session_id = ?').run(sessionId);
}

module.exports = {
  getDb,
  createSession,
  getSession,
  listSessions,
  updateSessionTitle,
  touchSession,
  deleteSession,
  addMessage,
  getSessionMessages,
  saveBlueprint,
  getBlueprint,
  matchBlueprints,
  listBlueprintSummaries,
  getCachedPackage,
  setCachedPackage,
  getConfig,
  setConfig,
  getAllConfig,
  saveFeedback,
  getFeedbackStats,
  saveCheckpoint,
  getCheckpoint,
  getSessionCheckpoints,
  clearSessionCheckpoints,
};
