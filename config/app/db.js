import { base32Decode, generateTOTP, hmacSha256Base64Url, randomBase64Url } from './authCrypto.js';
import { log } from './utils.js';

export class SqlClient {
  /**
   * @param {Object} config
   * @param {string} config.authSecret        - 与 Worker 的 AUTH_SECRET 一致
   * @param {string} config.totpSecretBase32  - 与 Worker 的 TOTP_SECRET_BASE32 一致
   * @param {string} config.baseUrl           - Worker 地址，如 https://xxx.workers.dev/
   */
  constructor({ authSecret, totpSecretBase32, baseUrl }) {
    if (!authSecret) throw new Error("authSecret is required");
    if (!totpSecretBase32) throw new Error("totpSecretBase32 is required");
    if (!baseUrl) throw new Error("baseUrl is required");

    this.authSecret = authSecret;
    this.totpSecretBase32 = totpSecretBase32;
    this.baseUrl = baseUrl;
    // 签名用的 path 必须与 Worker 端 new URL(request.url).pathname 一致
    this.path = new URL(baseUrl).pathname || "/";
    // 预解码 Base32 secret，避免每次请求重复解码
    this.secretBytes = base32Decode(totpSecretBase32);
  }

  /**
   * 执行 SQL，返回 Worker 返回的 JSON（D1 执行结果）
   * @param {string} sql
   * @returns {Promise<Object>}
   */
  async query(sql) {
    if (typeof sql !== "string" || sql.trim() === "") {
      throw new Error("sql must be a non-empty string");
    }

    const noise = randomBase64Url(24);
    const totp = generateTOTP(this.secretBytes);
    const message = JSON.stringify(["POST", this.path, noise, totp, sql]);
    const signature = hmacSha256Base64Url(this.authSecret, message);

    let res;
    try {
      res = await fetch(this.baseUrl, {
        method: "POST",
        headers: {
          "X-NOISE": noise,
          "X-TOTP": totp,
          "X-SIGNATURE": signature,
          "Content-Type": "text/plain",
        },
        body: sql,
      });
    } catch (err) {
      log(`sqlClient error: ${err.message}`);
      // 网络层失败：请求可能已到达服务端并消耗了 nonce，
      // 重试时需要重新调用 query() 生成新的 NOISE
      const e = new Error(`Network error: ${err.message}`);
      e.cause = err;
      throw e;
    }

    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }

    if (!res.ok) {
      log(`SQL request failed: HTTP ${res.status} ${
          data && data.error ? "- " + data.error : ""
        }`);
      const err = new Error(
        `SQL request failed: HTTP ${res.status} ${
          data && data.error ? "- " + data.error : ""
        }`
      );
      err.status = res.status;
      err.body = data;
      throw err;
    }

    return data;
  }
}
