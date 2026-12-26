
const MAX_SQL_BYTES = 64 * 1024;
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const TOTP_RE = /^\d{6}$/;

export default {
  async fetch(request, env, ctx) {
    // 1. 仅接受 POST
    if (request.method !== "POST") {
      return new Response('Hello World!');
    }

    // 2. 读取认证头
    const noise = request.headers.get("X-NOISE");
    const totp = request.headers.get("X-TOTP");
    const signature = request.headers.get("X-SIGNATURE");
    const splitToken = request.headers.get("X-SQL-SPLIT");

    if (!noise || !totp || !signature) {
      return json(
        { success: false, error: "Missing X-NOISE / X-TOTP / X-SIGNATURE" },
        401
      );
    }
    if (!NONCE_RE.test(noise)) {
      return json({ success: false, error: "Invalid X-NOISE format" }, 400);
    }
    if (!TOTP_RE.test(totp)) {
      return json({ success: false, error: "Invalid X-TOTP format" }, 400);
    }

    // 3. 读取 SQL 原文（必须与客户端签名时完全一致）
    const sql = await request.text();
    if (!sql || sql.trim() === "") {
      return json({ success: false, error: "Empty SQL" }, 400);
    }
    if (new TextEncoder().encode(sql).length > MAX_SQL_BYTES) {
      return json({ success: false, error: "SQL too large" }, 413);
    }
    let statements = [];
    if (splitToken) { // 按自定义分割符拆分
      statements = sql
        .split(splitToken)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    } else { // 没有分割符时，按单条语句处理
      statements = [sql.trim()];
    }
    if (statements.length === 0) {
      return json({ success: false, error: "No valid SQL statement found" }, 400);
    }

    // 4. 验证 HMAC-SHA256 签名
    // message 格式必须与客户端完全一致：
    // JSON.stringify(["POST", pathname, noise, totp, sql])
    const path = new URL(request.url).pathname;
    const message = JSON.stringify(["POST", path, noise, totp, sql]);
    const sigOk = await verifyHmac(env.AUTH_SECRET, message, signature);
    if (!sigOk) {
      return json({ success: false, error: "Invalid signature" }, 403);
    }

    // 5. 验证 TOTP（库默认允许前后各 1 个 30s 窗口）
    const totpOk = await verifyTOTP(totp, env.TOTP_SECRET_BASE32);
    if (!totpOk) {
      return json({ success: false, error: "Invalid or expired TOTP" }, 403);
    }

    // 6. 原子登记 nonce：直接 INSERT，靠主键冲突判断重放，
    //    避免先 SELECT 再 INSERT 的两次查询和并发窗口
    try {
      await env.DB
        .prepare(
          "INSERT INTO __worker_nonce (nonce, created_at) VALUES (?, unixepoch())"
        )
        .bind(noise)
        .run();
    } catch (err) {
      const msg = err?.message || "";
      if (/UNIQUE constraint failed/i.test(msg)) {
        return json({ success: false, error: "Replay detected" }, 409);
      }
      return json({ success: false, error: "Nonce store error" }, 500);
    }

    // 7. 执行 SQL 并返回 JSON
    try {
      const preparedStatements = statements.map((s) => env.DB.prepare(s));
      const results = await env.DB.batch(preparedStatements);
      return json(results, 200);
    } catch (err) {
      return json(
        { success: false, error: err?.message || "SQL execution failed" },
        500
      );
    }
  },
  async scheduled(controller, env, ctx) {
    try {
      await env.DB
        .prepare(
          "DELETE FROM __worker_nonce WHERE created_at < unixepoch() - 600"
        )
        .run();
    } catch (err) {}

  }
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function verifyHmac(secret, message, signatureB64Url) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  let sigBytes;
  try {
    sigBytes = base64UrlDecode(signatureB64Url);
  } catch {
    return false;
  }
  try {
    return await crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(message));
  } catch {
    return false;
  }
}

function base64UrlDecode(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function verifyTOTP(token, base32Secret) {
  const secretBytes = base32Decode(base32Secret);
  const timeStep = 30; // 30 秒
  const now = Math.floor(Date.now() / 1000);
  const counter = Math.floor(now / timeStep);

  // 允许前后各 1 个窗口（共检查 3 个）
  for (let i = -1; i <= 1; i++) {
    const expected = await generateHOTP(secretBytes, counter + i);
    if (timingSafeEqual(token, expected)) return true;
  }
  return false;
}

/**
 * 生成 HOTP（RFC 4226）
 */
async function generateHOTP(secretBytes, counter) {
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(4, counter); // 高 32 位为 0（JS Number 安全整数范围内足够）

  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign("HMAC", key, counterBuf);
  const hmac = new Uint8Array(signature);

  // Dynamic truncation
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(code % 1000000).padStart(6, "0");
}

/**
 * Base32 解码（RFC 4648，无填充）
 */
function base32Decode(base32) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = base32.toUpperCase().replace(/=+$/, "");
  const bytes = [];
  let bits = 0;
  let value = 0;

  for (const char of cleaned) {
    const idx = alphabet.indexOf(char);
    if (idx === -1) throw new Error("Invalid Base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

/**
 * 常量时间字符串比较
 */
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}