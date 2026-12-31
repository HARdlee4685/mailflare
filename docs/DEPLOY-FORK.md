# Mailflare 自托管 Fork 部署与运维说明

## 1. 说明

- 本仓库 fork 自上游 [coworkinc/mailflare](https://github.com/coworkinc/mailflare)，当前基于上游 `v0.7.4`（`234d85e3`）叠加自托管定制补丁，仅供自用部署，不向上游提交 PR，也不代表上游官方发行版。
- 上游项目的许可证与版权归原作者所有（自上游 0.7.3 起为 MIT），本 fork 保留全部许可证与署名信息。
- 预构建镜像：`ghcr.io/hardlee4685/mailflare:0.7.4`（公开包，`docker pull` 无需登录；包名沿用旧 GitHub 账号名 `hardlee4685`，与当前仓库路径不一致属正常现象）。

## 2. 相对上游 v0.7.4 的定制内容

- **隐藏许可证与付费墙**：`/licenses`、`/licenses/[plan]` 重定向到 `/admin`；管理后台/导航/搜索/标题/顶栏移除许可证入口与 `LicenseIndicator`；`branding` 付费回退与 `accounts` 的 `LicenseRequiredOverlay` 移除；`getLicenseEntitlements` 恒返回 `business` 全功能且席位无上限；`isTeamMailboxSharingEnabled` 恒为 `true`；插件 license 上下文恒为已授权；zh-CN/en 文案去除 Team/Pro 许可提示。
- **插件覆盖页面补丁**：0.7.2 中 `/deliverability` 与 `/mailboxes/[id]` 优先由插件 `plugin-app-email` 的页面渲染（核心目录同名文件仅作 fallback）。`scripts/fork-plugin-patches.mjs` 在 Dockerfile 的 deps 阶段 `fetch-plugins.mjs` 之后执行，把三处修复同步打到扩展页面：DMARC 隐藏表格外层 `div`、删除邮箱 `removeQueries({ queryKey: ["mailbox", id] })` + `router.replace`、`deleteMailbox` 对 404 视为成功。脚本幂等，找不到预期上游片段时构建失败，避免上游插件更新后静默丢补丁。
- **CI 工作流**：`.github/workflows/docker-image.yml` 去掉上游 `if: github.repository` 守卫，仅构建 `linux/amd64`，由本仓库的 Actions 推送镜像。
- **手动区域 DKIM 自检探测**：手动 DNS 区域（`zoneId` 为 `manual:*`）拿不到 Cloudflare 上报的 `dkim_selector`，原逻辑只能把 DKIM 记为 `unknown` 并在送达率页显示警告。`src/lib/domains/dns-audit.ts` 的 `checkKnownDkim` 改为在无 selector 时依次探测 `cf2024-1._domainkey.<域名>`（Cloudflare Email Sending）与 `resend._domainkey.<域名>`（Resend），任一命中且 `p=` 公钥非空即判 `ok`；都不命中仍保持 `unknown`。
- **其它小修**：删除邮箱 404 视为成功（核心 fallback）、DMARC 隐藏表格外层 `div`、对话框组件 `"use client"` 等（部分上游已吸收或由插件页面补丁覆盖）。

## 3. 镜像与构建

- CI 触发：`gh workflow run docker-image.yml --repo <owner>/<repo> --ref main`（需要对该仓库有写权限的 GitHub 凭据）。
- 标签规则：分支构建产出 `<package.json 版本>`（如 `0.7.4`）与 `sha-<短哈希>`；`latest` 仅在发布 release 时产生。
- 版本标签（如 `:0.7.4`）会被同分支后续推送覆盖；生产环境建议固定 `:sha-<短哈希>` 或镜像 digest。
- 本地构建：`docker build -t mailflare-local:0.7.4 .`。构建时需从 GitHub 拉取约 30 个插件，`next build` 内存占用较高（建议至少 4GB 内存或临时 swap），耗时明显长于 CI，不推荐。

## 4. 架构总览

- **应用容器**：单 Node 进程监听 `3000`（Next.js 应用、API 与 `/api/realtime` WebSocket）与 `25`（内置 SMTP 入站，STARTTLS）；数据持久化在 `/data`（默认 SQLite 卷），数据库迁移在启动时自动执行。
- **入站邮件**：域名 MX → 主机 `25` → STARTTLS → 插件评分（默认 SpamML）→ `inbox`/`spam` 入库 → 实时通知（`/api/realtime` 校验 Origin 与会话 Cookie）。
- **出站邮件**：`/api/send` → `SMTP_URL`（如 Resend SMTP）或 Cloudflare Email Sending / SES 等，发送状态见 `/api/messages/{id}/send-status`。
- **推荐前置**：Cloudflare 代理 + nginx `443` 回源 `127.0.0.1:3000`；`25` 端口由 Mailflare 独占并直连主机（同机不要同时运行其他占用 25 的 MTA）。
- **反向代理**：反代后设 `TRUST_PROXY=1`，使登录限速按真实客户端 IP 计算；`APP_URL` 必须与外部访问地址一致（登录 Origin 校验、WebSocket 来源校验与重置链接均依赖它）。

## 5. 环境变量（`.env.docker`）

| 变量 | 说明 | 示例 |
| --- | --- | --- |
| `APP_URL` | 外部访问地址 | `https://mail.example.com` |
| `TRUST_PROXY` | 位于反向代理后设为 `1` | `1` |
| `SMTP_INBOUND_PORT` | 内置 SMTP 入站端口，`0` 可关闭 | `25` |
| `MAIL_HOSTNAME` | 入站主机名（对应 MX 指向） | `mail.example.com` |
| `SMTP_TLS_CERT` | 入站 STARTTLS 证书路径 | `/certs/fullchain.pem` |
| `SMTP_TLS_KEY` | 入站 STARTTLS 私钥路径 | `/certs/privkey.pem` |
| `SMTP_URL` | 出站 SMTP 中继（如 Resend） | `smtps://resend:<api-key>@smtp.resend.com:465` |
| `SYSTEM_EMAIL_FROM` | 系统邮件（重置密码等）发件地址 | `no-reply@example.com` |
| `SMTP_MAX_SIZE` | 入站邮件大小上限（字节） | `10485760` |

可选：`CF_ACCOUNT_ID`/`CF_TOKEN`（Cloudflare Email Sending 或自动配置域名）、`RESEND_API_KEY`、`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_REGION`、`INBOUND_WEBHOOK_SECRET`、`BACKUP_RECOVERY_SECRET`、OIDC 单点登录变量等，完整列表见 `.env.docker.example`。

`.env.docker` 含密钥：权限设为 `600`，加入 `.gitignore`，不要提交到仓库。

## 6. 部署步骤

1. **准备**：公网 `25` 端口可入站的主机；Docker 与 docker-compose；域名 DNS 管理权；SMTP 入站 TLS 证书（如 Let's Encrypt DNS-01 签发，挂载到容器 `/certs:ro`）；可发信的中继账号（如 Resend 验证域名后的 SMTP 凭据）。
2. **拉镜像**：`docker pull ghcr.io/hardlee4685/mailflare:0.7.4`（生产建议固定 `:sha-<短哈希>` 或 digest）。
3. **写 `.env.docker`**：参考 `.env.docker.example`，权限 `600`。
4. **写 compose 文件**（示例，按需调整内存限制）：

```yaml
services:
  mailflare:
    image: ghcr.io/hardlee4685/mailflare:0.7.4
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"
      - "25:25"
    env_file: .env.docker
    volumes:
      - mailflare-data:/data
      - /opt/mailflare-certs:/certs:ro
    mem_limit: 700m

volumes:
  mailflare-data:
```

显式指定文件启动：`docker-compose -f <compose 文件> up -d`。注意仓库根目录的 `docker-compose.yml` 带 `build: .`，直接使用会触发源码构建。

5. **启动与初始化**：访问 `https://mail.example.com/setup`（或登录页）创建管理员邮箱与密码；在后台添加域名、邮箱、路由规则；按提示配置 DNS（MX/A/SPF/DKIM/DMARC）。若提供 Cloudflare Token，可在后台自动配置 Email Routing 与发信子域。
6. **反代与加固**：nginx `443` 仅放行 Cloudflare IP 段回源（走 CF 代理时）；证书自动续期；`25` 端口限速；监控磁盘与数据卷；定期备份 `/data` 与配置。

## 7. 常用运维

```bash
# 状态 / 日志 / 重启
docker ps --format "{{.Names}} {{.Image}} {{.Status}}"
docker logs --tail 100 <容器名>
docker-compose -f <compose 文件> restart

# 健康检查
curl -fsS http://127.0.0.1:3000/api/setup/status

# 登录（Origin/Referer 需与 APP_URL 一致），保存 cookie 后调用其它接口
curl -s -c cookie.txt -H "Content-Type: application/json" \
  -H "Origin: https://mail.example.com" -H "Referer: https://mail.example.com/login" \
  -d "{\"email\":\"<管理员邮箱>\",\"password\":\"<管理员密码>\"}" \
  http://127.0.0.1:3000/api/auth/login

curl -s -b cookie.txt http://127.0.0.1:3000/api/accounts
curl -s -b cookie.txt http://127.0.0.1:3000/api/branding
curl -s -b cookie.txt http://127.0.0.1:3000/licenses
```

- WebSocket 验证：`/api/realtime` 正确 Origin + 会话 Cookie 返回 `101`，错误 Origin 返回 `403`，无 Cookie 返回 `401`。
- 数据备份：备份 `/data` 卷（SQLite 可用 `.backup` 或停容器后拷贝），同时备份 `.env.docker` 与 compose 文件。
- 证书查看/续期与 nginx 重载按主机实际部署方式执行。

## 8. 升级与回滚

1. 备份 compose、`.env.docker` 与数据卷。
2. `docker pull ghcr.io/hardlee4685/mailflare:<新版本或 sha 标签>`（CI 构建完成后）。
3. 修改 compose 的 `image` → `docker-compose -f <compose 文件> up -d`。
4. 验证：`docker ps` 为 healthy、日志无 error、登录成功、`/api/accounts` 席位无上限、`/api/branding` 可自定义、`/licenses` 与 `/licenses/<plan>` 重定向 `/admin`、`/admin` 无许可证入口、WebSocket `101/403/401`、`25` 端口 STARTTLS 投递入库、发信状态为 `sent`。
5. 回滚：把 `image` 改回旧镜像或旧 digest 后 `up -d`；若数据库迁移不兼容，则停止容器并恢复数据卷备份。

## 9. 注意事项与已知限制

- 上游插件在镜像构建时从 GitHub 拉取（`scripts/fetch-plugins.mjs`）；`scripts/fork-plugin-patches.mjs` 依赖上游片段，若上游插件改动导致片段不匹配会构建失败，需要按新代码重新适配。
- 0.7.2 起 `/deliverability`、`/mailboxes/[id]` 由插件页面渲染，核心目录下同名文件只是 fallback。
- `/licenses` 路由已重定向，但仓库仍保留上游许可证相关文件及非 zh-CN/en 语言包的旧文案，后台不可见。
- 多 Resend 账号 / 一域一 key 未实现；VAPID 未配置；不提供商业支持。
- 分支构建产出的版本标签会被后续同分支推送覆盖，生产请固定 `:sha-<短哈希>` 或 digest。
- 本 fork 仅自用，升级上游版本时需重新移植补丁并验证。

## 10. 变更记录

- 2026-12-29：升级上游 `v0.7.2` 并移植全部 fork 补丁；新增插件页面构建期补丁；改由 GitHub Actions 构建并推送镜像；生产切换至 GHCR 镜像。
- 2026-12-30：升级上游 `v0.7.3`；`SYSTEM_EMAIL_FROM` 白名单与 WebSocket 升级处理已由上游修复吸收，删除对应 fork 补丁，`server/index.ts`、`server/runtime/env.ts` 与上游完全一致；上游许可证改为 MIT。
- 2026-12-31：升级上游 `v0.7.4`（冲突仅 `licenses/[plan]/page.tsx`，保留 fork 的 `/admin` 重定向存根）；新增手动区域 DKIM 自检探测，送达率页不再误报 DKIM `unknown`。
- 2026-12-26：基于上游 0.6.9 首次部署自托管 fork。
