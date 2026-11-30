# Threads 网页与应用协议调查

## 当前状态（2026-12-01）

用户要求完整原生客户端，允许分析自己使用的网页及应用流量。联邦镜像不作为全量替代。本轮并未读取浏览器 Cookie、生成令牌或发送账号写入操作。

早前的 `ERR_CONNECTION_REFUSED` 已不代表当前状态。用户恢复网络并授权继续后，本轮使用独立 Chrome 配置目录访问公开作者页，未改系统代理、未安装根证书或关闭证书校验。`chrome-devtools-mcp@1.14.0` 已安装在 `C:/tmp/threads-browser-tools`，通过真实 stdio MCP 握手列出 33 个工具，完成打开页面、列出网络请求、读取响应和页面 JSON 检查。

2026-11-30 实测公开 `@threads` 作者页返回 HTTP 200；首屏内嵌 JSON 有 5 条去重帖子，DOM 同时有 5 个帖子链接。`parse-public-profile-html.mjs` 已从实际捕获的 HTML 提取出 5 条公开帖子。抓到的 `fetchBarcelonaExperimentQuery`（doc_id `28873607388967973`）只返回实验配置，不是帖子查询；其他仅在请求列表出现的 HTTP 200 不计为帖子接口验证成功。网页同时有登录提示，当前没有登录账号数据。

2026-12-01 更新：已确认当前 `appliedTier: strong`，补齐接入包 manifest，并通过插件管理器安装启用 `@local/threads-browser-mcp@1.0.0`，结果为 `application: applied`。已实际调用 DSH 注册的 `mcp__threads_browser__list_pages`、`new_page` 和 `evaluate_script`；独立可见 Chrome 成功打开 `@threads`，页面 `readyState: complete`，DOM 有 27 个帖子链接，并仍显示登录入口。27 是链接数，不代表去重帖子数或登录账号接口通过。工具接入已完成，无须重启；未关闭文件保护。

REA 仍未安装：当前 Node 24.14.0 不满足所查 `rea-agents@7.0.0` 的 engine 要求。当前已可使用 Chrome DevTools MCP 继续调查。插件安装时另有 inspector 插件关于 `globalThis.fetch` accessor 的警告，但未阻止 Threads 浏览器工具注册及本次实际调用。

## 已核实的公开源码线索

下表表示源码中存在的实现，不表示当前服务已验证成功。

| 能力 | 网页线索 | Android / 移动端线索 |
|---|---|---|
| 首页 | 当前网页 query 待实际采集 | `/api/v1/feed/text_post_app_timeline/` |
| 关注流 | 待采集，与首页分开 | `/api/v1/feed/text_post_app_following_timeline/` 仅候选封装和 mock 证据 |
| 搜索 | `BarcelonaSearchResultsQuery` / `BarcelonaSearchUserResultsQuery`；首屏与分页 query 分开 | `/api/v1/users/search/`，较新封装另用 `/fbsearch/topsearch_flat/` |
| 作者 | 公开资料页 SSR；`BarcelonaProfileThreadsTabQuery` | 待当前流量确认 |
| 详情回复 | 公开帖子页 SSR / `BarcelonaPostPageQuery` | `/api/v1/text_feed/{postID}/replies/` |
| 点赞 / 取消 | 当前 mutation 待采集 | `/api/v1/media/{mediaID}/like/` / `unlike/` |
| 纯文字发布 | 当前 mutation 待采集 | `/api/v1/media/configure_text_only_post/` |

网页使用 LSD / DTSG / 浏览器会话等机制，移动端历史实现使用 `Bearer IGT:2` 与 Barcelona UA；不能互换。文档 ID 会轮换，不硬编码为已验证的常量。移动端两个主要参考已于 2023 年归档；较新候选没有完整登录且依赖外部签名 daemon，不能直接当客户端底座。

公开固定来源：

- [go-threads 网页端点与 query](https://github.com/anatolykoptev/go-threads/blob/146e774078f90c667fd981dd28c2801ebcdc5a88/endpoints.go)
- [go-threads 搜索及首屏限制](https://github.com/anatolykoptev/go-threads/blob/146e774078f90c667fd981dd28c2801ebcdc5a88/search.go)
- [go-threads SSR / GraphQL 解析](https://github.com/anatolykoptev/go-threads/blob/146e774078f90c667fd981dd28c2801ebcdc5a88/graphql.go)
- [outgram 网页实现](https://github.com/PythonicCafe/outgram/blob/fb2fe65aca49e1444a7ce1611208278859579bc0/outgram/threads.py)
- [junhoyeo 历史移动端实现](https://github.com/junhoyeo/threads-api/blob/88d9e508702115cce902e6f92882d3da984f8158/threads-api/src/threads-api.ts)
- [molkex Following 候选](https://github.com/molkex/threads-private-api/blob/921662aad651638505a4c37d69b7e67160a5650a/threadsflow/modules/feed.py)
- [molkex 外部签名及 fallback](https://github.com/molkex/threads-private-api/blob/921662aad651638505a4c37d69b7e67160a5650a/threadsflow/remote_signer.py)

## 本机采集与脱敏

优先在现有浏览器开发者工具 Network 查看正常浏览产生的请求；不必安装根证书。仅针对用户自己的会话。先捕获只读：首页、关注流、搜索、同帖详情及下一页。错误、登录挑战、验证码或限流应原样记录为未通过，不自动绕过或重试认证。

`tools/threads-data/inspect-network-har.mjs` 从本机 HAR 生成独立元数据报告：

```text
node tools/threads-data/inspect-network-har.mjs C:/tmp/private-threads.har C:/tmp/threads-protocol-metadata.json
```

HAR 可能包含会话凭据和个人内容，原件留在仓库外，不上传。工具不输出请求/响应头、原始 URL、参数值或帖子正文。报告仅保留固定官方主机、模板路径、HTTP 方法/状态、受限静态 operation/doc_id，以及白名单字段的类型。用户标识路径统一为 `{segment}`。输出文件必须新建，不覆盖输入。大小限制 64 MiB、最多两万条；超限和错误只显示固定消息。

检查器支持普通 JSON 和受限 NDJSON：先解析完整 JSON，失败后允许 2–128 个非空对象/数组片段，支持开头 `for(;;);` 和末尾一个换行；任何片段无效则省略整个响应结构。流式报告只保留片段数与各片段的白名单字段类型。不解析 WebSocket、二进制或 base64 内容。任何报告都不含可用于重新登录的会话材料。

`tools/threads-data/parse-public-profile-html.mjs` 是独立、离线的公开作者首屏解析器，只解析 `application/json` script，不执行网页脚本，不读取或输出会话材料。输入限 4 MiB，限制遍历规模，按指定作者过滤并去重，长 ID 必须保留字符串；输出最多 25 条公开帖子，字段对应现有 `PublicPost` 模型。输出包含公开正文，应保留在仓库外；CLI 只显示数量，使用新文件输出，不覆盖已有文件。原始捕获也保留在仓库外，未提交。

```text
node tools/threads-data/parse-public-profile-html.mjs C:/tmp/threads-browser-tools/captured-document.private.html threads C:/tmp/public-posts.private.json
node --test tools/threads-data/inspect-network-har.test.mjs tools/threads-data/parse-public-profile-html.test.mjs
```

离线解析阶段的 16 项测试通过；实际 HTML 提取 5 条帖子。离线解析器明确返回 `pagination: unverified` 和空游标。2026-12-01 已另行完成下面的独立开发中转及 ArkTS 调用链；尚未在设备上验证。

## 官方公开网页 → 本机中转 → 原生界面

- [公开网页提取器](../tools/threads-data/official-public-extractor.mjs) 在浏览器内只投影作者页的 `data.mediaData`，详情的 `data.media` 按原始 `main.id` 精确关联分片，只读 `direct_replies` 与 `pinned_replies`；不把推荐帖合入回复。媒体类型按实际非空媒体数组判定。
- [浏览器客户端](../tools/threads-data/official-browser-client.mjs) 通过已安装的 Chrome DevTools MCP 读公开页面，使用独立配置目录、串行请求、超时取消与逐字节 UTF-8 解码。默认无头；可显式切到可见窗口完成正常用户登录。提取代码不读取 Cookie 或认证存储，不输出网络原文。
- [开发中转](../tools/threads-data/official-dev-relay.mjs) 仅监听回环 `127.0.0.1:18951`，仅接受作者页和帖子详情的 GET 请求，过滤 Host、浏览器来源与未知参数，不开放 CORS，不透传令牌。响应只含固定公开字段、固定错误及 `source: threads-public-web`；最多 25 帖或 25 回复、正文 4000 字符、256 KiB 响应。游标始终为空；超过数量限制不会误报列表已结束。
- [原生读取模型](../app/entry/src/main/ets/model/OfficialThreadsReader.ets) 使用固定回环地址、禁代理/缓存/重定向、3 秒连接与 60 秒读取限制，校验来源和精确帖子编号。[阅读界面](../app/entry/src/main/ets/components/ThreadsPublicPane.ets) 新增「官方公开」来源与原生详情/回复，保留联邦来源；返回、切源和查询变更会作废旧请求。官方媒体展示尚未实现。

2026-12-01 实测整个回环链路：公开 `@threads` 作者页 **5 条帖子**；帖子 `DgX0n4kJSaS` 返回主帖和 **21 条去重公开回复**，详情 `pagination: login_required`、空游标。数量是本次动态页面快照，不是固定接口保证。首页和搜索均实际出现登录对话框，未验证登录账号的首页、关注流、搜索或回复下一页。

本机运行示例（实际安装路径仅适用于当前开发机）：

```bash
node tools/threads-data/official-dev-relay.mjs \
  --mcp-entry C:/tmp/threads-browser-tools/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js \
  --chrome-path 'C:/Program Files/Google/Chrome/Application/chrome.exe' \
  --profile-dir C:/tmp/threads-browser-profile-official-visible \
  --headless false
```

默认端口 18951，`--port` 可指定端口但原生模型固定使用 18951。无头模式可省略 `--headless false`。可见模式启动时会保留一个官方首页标签用于正常登录，提取请求另开后台标签并在结束时关闭。可见模式使用这里指定的专用目录，不复用 DSH 浏览器工具原先的配置目录；登录须在该专用窗口由用户正常完成，关闭窗口或遇到挑战后不会自动绕过认证。当前代码只读取公开作者页和帖子首屏，登录不会自动增加尚未实现的首页/搜索协议。不要同时启动两个中转占用同一端口或浏览器目录。

对自己的已连接设备建立回环转发后，在现有公开阅读页选择「官方公开」→「试读 @threads」→「查看官方公开帖子」。同机本地程序能够访问开发中转，Host/来源检查不是用户身份认证；本中转不是生产部署方式。

```text
hdc -t <准确设备号> rport tcp:18951 tcp:18951
node --test tools/threads-data/*.test.mjs tools/public-resume.test.mjs tools/reading-tabs-a11y.test.mjs
```

最终执行 `node --test tools/*.test.mjs tools/threads-data/*.test.mjs`：**290 项全部通过**，0 失败、取消或跳过；`git diff --check` 通过。覆盖旧功能回归、真实模型源码执行、回复隔离、字符串长 ID、输入边界、UTF-8 分段、取消/串行、固定错误及仅可见模式打开登录页。

ArkTS 已在独立临时快照中 `assembleHap` 编译成功并生成未签名 HAP。当前安装 SDK 为 26.0.1，因此只把临时快照的 `compileSdkVersion` 从 26.0.0 改为 26.0.1；仓库构建配置、兼容和目标版本不变。HDC 未列出设备，没有签名、安装或真机运行验证。

## 下一轮实施顺序

1. 使用正常用户登录流程建立专用浏览器会话；遇到认证挑战时由用户完成。继续捕获帖子查询及下一页，记录实际 friendly name / doc_id 与响应结构。公开作者首屏已确认，但不足以验证登录数据或分页。
2. 分别核对真实首页和关注流，不以公开作者页替代；按原帖 ID 核对详情与回复分页。
3. 已接入公开作者页及帖子首屏的独立中转和 ArkTS 模型；取得真实账号读链路后扩展协议能力，继续保持长 ID 字符串和来源隔离。
4. 会话按平台安全存储保管，不进入对话、源码或安装包；首次登录和认证挑战走正常用户流程。
5. 只有账号读链路稳定且用户明确指定测试动作后，验证可逆互动与测试发布。功能以实际服务端结果回查为准，不以 HTTP 200 或 mock 通过宣称完整。

当前已完成：Chrome DevTools MCP 的 DSH 接入、真实公开页面采集、离线解析与 NDJSON 元数据检查、独立官方公开只读中转、原生作者页/详情/回复入口、真实 5 帖及主帖/21 回复的中转验证、ArkTS 未签名构建。当前仍未完成：登录后首页/关注流/搜索、回复下一页与账号操作协议、官方媒体展示、签名安装及真机回归。REA 没有安装，当前浏览器工具已能支撑这条调查链路。
