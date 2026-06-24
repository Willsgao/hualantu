-- 画蓝图 · 数据库 Schema (SQLite)

-- 会话表
CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL DEFAULT '新蓝图',
    status      TEXT NOT NULL DEFAULT 'active',
    created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 消息表
CREATE TABLE IF NOT EXISTS messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role        TEXT NOT NULL,
    type        TEXT NOT NULL DEFAULT 'message',
    content     TEXT NOT NULL,
    metadata    TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);

-- 蓝图方案表
CREATE TABLE IF NOT EXISTS blueprints (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    title       TEXT,
    tech_stack  TEXT,
    packages    TEXT,
    architecture_mermaid TEXT,
    roadmap_json TEXT,
    risks       TEXT,
    raw_markdown TEXT,
    keywords    TEXT,
    tags        TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_blueprints_session ON blueprints(session_id);

-- 包元数据缓存表
CREATE TABLE IF NOT EXISTS pkg_cache (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ecosystem   TEXT NOT NULL,
    pkg_name    TEXT NOT NULL,
    gh_repo     TEXT,
    stars       INTEGER DEFAULT 0,
    issues_open INTEGER DEFAULT 0,
    last_commit TEXT,
    last_release TEXT,
    license     TEXT,
    health_score REAL DEFAULT 0,
    summary     TEXT,
    crawled_at  TEXT DEFAULT (datetime('now','localtime')),
    expires_at  TEXT,
    UNIQUE(ecosystem, pkg_name)
);

CREATE INDEX IF NOT EXISTS idx_pkg_cache_name ON pkg_cache(ecosystem, pkg_name);

-- 配置表
CREATE TABLE IF NOT EXISTS config (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT DEFAULT (datetime('now','localtime'))
);

-- 用户反馈表
CREATE TABLE IF NOT EXISTS feedback (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    rating      TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_feedback_session ON feedback(session_id);

-- 流水线阶段缓存表（中间产物持久化）
CREATE TABLE IF NOT EXISTS pipeline_checkpoints (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    stage_name  TEXT NOT NULL,
    result_json TEXT NOT NULL,
    content_snapshot TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    expires_at  TEXT,
    UNIQUE(session_id, stage_name)
);

CREATE INDEX IF NOT EXISTS idx_checkpoint_session ON pipeline_checkpoints(session_id);

-- 预置默认配置
INSERT OR IGNORE INTO config (key, value) VALUES
    ('llm_provider', '"ollama"'),
    ('llm_model', '"qwen2.5:7b"'),
    ('llm_base_url', '"http://localhost:11434/v1"'),
    ('llm_api_key', '""');
