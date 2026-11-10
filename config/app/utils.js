// 可重试的网络类错误特征（统一小写匹配）：DNS 解析失败、连接被拒/重置/超时、网络断开、代理与协议层故障等
const NETWORK_ERROR_PATTERNS = [
    // DNS 解析失败
    'net::err_name_not_resolved',
    'net::err_name_resolution_failed',
    // 连接建立/传输失败
    'net::err_connection_refused',
    'net::err_connection_reset',
    'net::err_connection_closed',
    'net::err_connection_aborted',
    'net::err_connection_failed',
    'net::err_connection_timed_out',
    'net::err_empty_response',
    'net::err_invalid_response',
    'net::err_address_unreachable',
    // 网络不可用 / 网络环境变化
    'net::err_internet_disconnected',
    'net::err_network_changed',
    'net::err_network_io_suspended',
    // 代理 / 隧道
    'net::err_proxy_connection_failed',
    'net::err_tunnel_connection_failed',
    // 超时
    'net::err_timed_out',
    // TLS / HTTP 协议层故障
    'net::err_ssl_protocol_error',
    'net::err_ssl_version_or_cipher_mismatch',
    'net::err_http2_protocol_error',
    'net::err_quic_protocol_error',
    // Node 侧常见网络错误码（ws/axios 等底层抛出）
    'enotfound',
    'eai_again',
    'etimedout',
    'econnreset',
    'econnrefused',
    'econnaborted',
    'ehostunreach',
    'enetunreach',
    'enetdown'
];

/**
 * 判断错误是否属于可重试的网络类错误（如 net::ERR_NAME_NOT_RESOLVED）
 * @param {any} error Error 对象或错误信息字符串
 * @returns {boolean}
 */
export function isNetworkError(error) {
    if (error == null) return false;
    const message = String(error.message || error).toLowerCase();
    return NETWORK_ERROR_PATTERNS.some((pattern) => message.includes(pattern));
}

export function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export function sleepRandom(min, max) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return sleep(ms);
}

export function log(...args) {
    console.log(`[${new Date().toLocaleString()}]`, ...args);
}

export function getTodayDate() {
    return new Date().toLocaleDateString();
}
