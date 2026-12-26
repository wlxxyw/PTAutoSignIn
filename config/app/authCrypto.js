import crypto from 'node:crypto';

/**
 * 生成 TOTP（RFC 6238），SHA-1、30 秒、6 位，
 * 与 Worker 端 verifyTOTP 的当前窗口一致
 * @param {Buffer} secretBytes
 * @param {number} [timeStep=30]
 * @param {number} [digits=6]
 * @returns {string}
 */
export function generateTOTP(secretBytes, timeStep = 30, digits = 6) {
  const counter = Math.floor(Date.now() / 1000 / timeStep);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto
    .createHmac("sha1", secretBytes)
    .update(counterBuf)
    .digest();

  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(code % 10 ** digits).padStart(digits, "0");
}

/**
 * Base32 解码（RFC 4648，无填充）
 * @param {string} base32
 * @returns {Buffer}
 */
export function base32Decode(base32) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = base32.toUpperCase().replace(/=+$/, "");
  const bytes = [];
  let bits = 0;
  let value = 0;

  for (const char of cleaned) {
    const idx = alphabet.indexOf(char);
    if (idx === -1) throw new Error(`Invalid Base32 character: ${char}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
      // 清理已消费的高位，避免 32 位溢出
      value = value & ((1 << bits) - 1);
    }
  }
  return Buffer.from(bytes);
}

/**
 * HMAC-SHA256 签名，输出 base64url
 * @param {string} secret
 * @param {string} message
 * @returns {string}
 */
export function hmacSha256Base64Url(secret, message) {
  return crypto
    .createHmac("sha256", secret)
    .update(message)
    .digest("base64url");
}

/**
 * 生成随机字符串（base64url），用于请求 NOISE 等
 * @param {number} [bytes=24]
 * @returns {string}
 */
export function randomBase64Url(bytes = 24) {
  return crypto.randomBytes(bytes).toString("base64url");
}
