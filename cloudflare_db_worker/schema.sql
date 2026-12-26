-- Cloudflare D1 初始化脚本
-- 使用方式：npx wrangler d1 execute pt_auto_signin --file=./schema.sql --remote

-- 签到日志表（对应 config/app/dbLogger.js 的 INSERT 字段）
CREATE TABLE IF NOT EXISTS log (
    id TEXT PRIMARY KEY,
    site_name TEXT NOT NULL DEFAULT '',
    log_level INTEGER NOT NULL DEFAULT 1,
    info TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_log_site_name ON log (site_name);
CREATE INDEX IF NOT EXISTS idx_log_log_level ON log (log_level);

-- Worker 防重放 nonce 表（对应 worker.js）
CREATE TABLE IF NOT EXISTS __worker_nonce (
    nonce TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_worker_nonce_created_at ON __worker_nonce (created_at);
