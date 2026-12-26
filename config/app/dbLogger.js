import { nextSnowflakeId } from './snowflake.js';

const LOG_LEVEL_MAP = {
  DEBUG: 0, TRACE: 0,
  INFO: 1,
  WARN: 2, WARNING: 2,
  ERROR: 3,
  FATAL: 4,
};

function sqlEscape(value) {
  return String(value).replace(/'/g, "''");
}

/** 支持传数字(0-4)或字符串('INFO'/'error'...)，默认 INFO */
function normalizeLogLevel(level) {
  if (typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 4) {
    return level;
  }
  const n = LOG_LEVEL_MAP[String(level ?? '').toUpperCase()];
  return n === undefined ? 1 : n;
}

function stringifyInfo(info) {
  if (info == null) return '';
  if (typeof info === 'string') return info;
  try {
    return JSON.stringify(info);
  } catch {
    return String(info);
  }
}

/**
 * 写入一条日志到数据库
 * @param {import('./db.js').SqlClient | null} sqlClient
 * @param {number|string} logLevel 0-4 或 'INFO'/'WARN'/'ERROR' 等
 * @param {string} site 站点域名
 * @param {any} info 日志内容
 * @returns {Promise<Object|null>}
 */
export async function dbLog(sqlClient, logLevel, site, info) {
  try {
    if (!sqlClient) return null;
    const id = nextSnowflakeId();
    const level = normalizeLogLevel(logLevel);
    const siteName = sqlEscape(site ?? '');
    const infoStr = sqlEscape(stringifyInfo(info));

    const sql = `INSERT INTO log (id, site_name, log_level, info) VALUES ('${id}', '${siteName}', ${level}, '${infoStr}')`;

    return await sqlClient.query(sql);
  } catch (err) {
    return null;
  }
}
