// ===================== 雪花算法 ID 生成器 =====================
// 41 bits 时间戳 | 5 bits 数据中心 | 5 bits 机器 | 12 bits 序列号
const SNOWFLAKE_EPOCH = 1700000000000n; // 自定义纪元(ms)，建议改成项目上线时间
const DATACENTER_ID = 1n;               // 0-31
const WORKER_ID = 1n;                   // 0-31
const SEQUENCE_MASK = 0xfffn;           // 12 bits = 4095

let lastTimestamp = -1n;
let sequence = 0n;

/**
 * 生成雪花算法 ID（以字符串返回，避免 JS Number 精度丢失）
 * @returns {string}
 */
export function nextSnowflakeId() {
  let timestamp = BigInt(Date.now());

  // 时钟回拨保护
  if (timestamp < lastTimestamp) {
    const offset = lastTimestamp - timestamp;
    if (offset > 5n) {
      throw new Error(`Clock moved backwards by ${offset}ms`);
    }
    while (timestamp < lastTimestamp) timestamp = BigInt(Date.now());
  }

  if (timestamp === lastTimestamp) {
    sequence = (sequence + 1n) & SEQUENCE_MASK;
    if (sequence === 0n) {
      // 当前毫秒序号用尽，等到下一毫秒
      while (timestamp <= lastTimestamp) timestamp = BigInt(Date.now());
    }
  } else {
    sequence = 0n;
  }
  lastTimestamp = timestamp;

  return (
    ((timestamp - SNOWFLAKE_EPOCH) << 22n) |
    (DATACENTER_ID << 17n) |
    (WORKER_ID << 12n) |
    sequence
  ).toString();
}
