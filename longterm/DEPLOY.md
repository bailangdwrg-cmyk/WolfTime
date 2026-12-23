# 白狼时光 · 长期连接试验版

本分支独立于 main / 原 GitHub Pages 站点。未完成真实部署前，不要删除原站点、撤销旧授权或改动 Dot 的提醒规则。

## 部署（Cloudflare Workers Free）

1. 在 https://dash.cloudflare.com/ 登录 Cloudflare，进入 Workers & Pages，创建 Worker，选择导入 GitHub 仓库，仅授权 WolfTime 仓库。Worker 名称必须为 wolftime-private。
2. 选择生产分支 longterm-auth，根目录为仓库根目录（.），构建命令为 node longterm/build.mjs，部署命令为 npx wrangler deploy。不要选择付费套餐。根目录 wrangler.jsonc 会自动创建 SQLite Durable Object 存储；不需要自行申请数据库或长期服务器。
3. 完成部署后复制实际的 HTTPS workers.dev 地址（无末尾斜线）。初次部署没有 OAuth 配置时，页面可打开，但授权接口会拒绝请求。不要使用预览 URL。
4. 在 https://console.cloud.google.com/auth/overview/personal 使用原日历的 Google 账号创建新的 Personal mode 项目，选择 Web application。授权回调 URI 填写上一步实际地址加 /auth/callback。新项目启用 Google Calendar API（https://console.cloud.google.com/apis/library/calendar-json.googleapis.com），如控制台要求配置数据权限，使用 openid、email 与 https://www.googleapis.com/auth/calendar.events。
5. 把 Google Client ID、Client Secret 直接保存在 Cloudflare Worker 的 Settings → Variables and Secrets（运行时变量，不是 Build variables）。设置如下：
   - APP_ORIGIN：实际 HTTPS Worker 地址（无末尾斜线）
   - OWNER_EMAIL：创建个人模式项目且实际使用日历的 Google 邮箱
   - GOOGLE_CLIENT_ID：新 OAuth 客户端 ID
   - GOOGLE_CLIENT_SECRET：新 OAuth 客户端密钥，选择 Secret 类型
   保存并部署变量变更。不要把 Client Secret 发给任何聊天、提交到 GitHub、写入前端，或复制到截图中。
6. 打开 Worker 地址，点击快速连接，用正确账号授权。以后浏览器通过 HttpOnly/Secure/SameSite Cookie 识别本设备，后端保存和自动续期 Google 令牌。应用会话在活跃时滚动延长为 180 天；不代表 Google 令牌或浏览器 Cookie 永不过期。退出本设备会删除服务器对应会话，不影响其他设备；要撤销整个应用的授权，请使用 Google 账号的第三方连接管理。

## 验收（尚需真实部署验证）

- 打开新站点：登录前不能获取任何云端日程；登录后能加载原主日历。
- 在 Edge 与手机浏览器分别授权，重新打开页面应保持登录。超过一小时后再加载云端日程，应无需授权。超过七天后复查。
- 新建明确命名的测试日程，确认仅创建一次、完成状态描述和 popup/email 提醒都正确；完成后确认 Dot 不提醒。不要用真实待办做破坏性测试。
- 退出本设备后，刷新应显示尚未连接，其他已同步的 Google 日历事件与 Dot 规则仍在。
- 原站点的数据保留。两个域名的浏览器本地数据不共享；已同步的云端日程无需迁移。先在原站点备份，检查是否存在未同步事项；不要盲目导入整份备份或重新上传历史任务，以免本地镜像遮住云端较新的修改。
- 如新站有问题，继续使用原 GitHub Pages。不要撤销旧 OAuth 授权。

## 安全与边界

后端只代理 primary 日历的 GET/POST/PATCH，修改请求要求同源并对 PATCH 要求 If-Match，不提供删除接口。OAuth state + PKCE、仅指定 Google 所有者、随机 HttpOnly cookie、会话哈希键、服务端令牌存储；未启用请求日志，Service Worker 仅缓存静态文件，不缓存授权及日历响应。Cloudflare 账户管理员仍能控制后端，应保护其账号及开启双重认证。单用户使用，未进行独立渗透测试；Google、Cloudflare、网络政策或浏览器数据清理仍可能需要重新授权。原有同步逻辑的冲突处理及纯云端勾选提醒行为不是这次改造范围。

## 检查记录

分支实际源码已通过前端、Worker 与 Service Worker JavaScript 语法检查。用模拟 Web API、模拟 OAuth 响应和模拟存储执行 16 项行为检查通过，涵盖 OAuth state、非所有者、拒绝匿名访问、CSRF、If-Match、自动续期、退出和 invalid_grant。尚未执行真实 Cloudflare 构建或 Google 授权、手机实测；没有修改真实日程。

官方文档：
- https://support.google.com/cloud/answer/15544987
- https://developers.google.com/identity/protocols/oauth2/web-server
- https://developers.cloudflare.com/workers/ci-cd/builds/configuration/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
