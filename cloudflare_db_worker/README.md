# Cloudflare D1 数据库日志 Worker

本目录提供可选的 Cloudflare Worker 代理：接收 manager 容器发来的签名 SQL 请求，在 Cloudflare D1 中执行，用于记录签到日志。

## 文件说明

| 文件 | 说明 |
|------|------|
| `worker.js` | Worker 入口脚本：校验 HMAC-SHA256 签名、TOTP、防重放 nonce，并代理执行 D1 SQL；`scheduled` 定时清理过期 nonce |
| `wrangler.toml` | Wrangler 配置：指定入口 `main = "worker.js"`、D1 绑定 `DB`、定时任务 `[triggers] crons` |
| `schema.sql` | D1 初始化 SQL：创建 `log` 日志表、`__worker_nonce` 防重放表及索引 |
| `.dev.vars.example` | 本地开发环境变量示例（复制为 `.dev.vars`，已被 Git 忽略） |

## 部署步骤

需要 Node.js 与 Wrangler（`npx wrangler` 可直接使用）：

```bash
cd cloudflare_db_worker

# 1. 登录 Cloudflare
npx wrangler login

# 2. 创建 D1 数据库，并记录返回的 database_id
npx wrangler d1 create pt_auto_signin

# 3. 编辑 wrangler.toml，将 database_id 替换为实际值
#    [[d1_databases]]
#    binding = "DB"
#    database_name = "pt_auto_signin"
#    database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"

# 4. 初始化数据库表结构（线上数据库）
npx wrangler d1 execute pt_auto_signin --file=./schema.sql --remote

# 5. 配置 Worker 密钥（与 manager 环境变量保持一致）
npx wrangler secret put AUTH_SECRET
npx wrangler secret put TOTP_SECRET_BASE32

# 6. 部署 Worker
#    部署后会自动启用 wrangler.toml 中的 cron 定时任务
npx wrangler deploy
```

> `TOTP_SECRET_BASE32` 必须是合法的 Base32 字符串，例如可用 `openssl rand -base64 20 | base32` 生成；`AUTH_SECRET` 可用 `openssl rand -base64 32` 生成。两者需与 manager 容器的 `DB_TOTP_SECRET_BASE32`、`DB_AUTH_SECRET` 一致。

部署完成后，在根目录 `docker-compose.yml` 的 `manager.environment` 中配置：

```yaml
DB_AUTH_SECRET: 与 Worker 的 AUTH_SECRET 一致
DB_TOTP_SECRET_BASE32: 与 Worker 的 TOTP_SECRET_BASE32 一致
DB_BASE_URL: https://<你的-worker-域名>/   # 注意路径需与签名使用的 pathname 一致
```

三项同时配置后，manager 容器每次执行签到任务时会通过 `config/app/db.js` 自动写入日志。

## 定时任务说明

`worker.js` 的 `scheduled()` 会清理 `__worker_nonce` 中超过 10 分钟的 nonce 记录。`wrangler.toml` 中已配置定时触发器：

```toml
[triggers]
crons = ["*/10 * * * *"]
```

部署 Worker 后该定时任务自动生效，无需额外配置；可在 Cloudflare 控制台 Worker 的 Triggers / Cron Events 中确认。本地开发时在 `.dev.vars` 中填写 `AUTH_SECRET` 和 `TOTP_SECRET_BASE32`，并先执行 `npx wrangler d1 execute pt_auto_signin --file=./schema.sql --local` 初始化本地 D1。

## 日志查询示例

```bash
# 查看最近 100 条日志
npx wrangler d1 execute pt_auto_signin --remote \
  --command "SELECT * FROM log ORDER BY id DESC LIMIT 100"

# 查看指定站点日志
npx wrangler d1 execute pt_auto_signin --remote \
  --command "SELECT * FROM log WHERE site_name = 'example.org' ORDER BY id DESC LIMIT 50"
```
