# Threads 网页与应用协议调查

## 当前状态（2026-11-30）

用户要求完整原生客户端，允许分析自己使用的网页及应用流量。联邦镜像不作为全量替代。本轮并未读取浏览器 Cookie、生成令牌或发送账号写入操作。

当前现有 Edge 访问公开 `https://www.threads.com/@threads` 返回 `ERR_CONNECTION_REFUSED`，因此尚未采到当前网站的真实请求。此前开发代理 `127.0.0.1:7897` 连接拒绝；系统代理仍关闭，Clash Verge 服务停止操作也因权限不足失败。用户随后明确反对通过校园网络启用代理，因此本轮不再启动 Clash、不改系统网络设置、不重试任何在线请求。此网络阻塞不证明接口不存在。没有安装系统根证书、TLS 中间人或关闭证书校验。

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

此工具仅处理标准 HAR 中的 JSON 响应结构；不解析 WebSocket、二进制、base64 内容或流式多段 JSON。缺少 response 结构不表示服务没有返回数据，需在 Network 检查流式内容。任何报告都不含可用于重新登录的会话材料。

## 下一轮实施顺序

1. 网络可访问后，抓取现行网页只读请求及第一页/下一页，记录当前 friendly name / doc_id 与响应结构。
2. 分别核对真实首页和关注流，不以公开作者页替代；按原帖 ID 核对详情与回复分页。
3. 在本机创建独立网页协议适配器，先验证只读请求及错误/过期处理，再接 ArkTS 数据模型。长 ID 保留字符串。
4. 会话按平台安全存储保管，不进入对话、源码或安装包；首次登录和认证挑战走正常用户流程。
5. 只有账号读链路稳定且用户明确指定测试动作后，验证可逆互动与测试发布。功能以实际服务端结果回查为准，不以 HTTP 200 或 mock 通过宣称完整。

当前仍未完成：真实网页请求采集、现行登录账号请求复现、账号操作及完整原生数据接入。
