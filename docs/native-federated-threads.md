# 真实 Threads 公开作者 · 原生阅读开发候选

「搜索 → Threads 公开作者 · 原生阅读」使用原生 ArkUI Search、List、Text 和 Button。输入完整用户名（可带 `@`），或用「试读 @threads」；在列表末端点「加载更多」。原帖链接是单独的系统浏览器操作，列表正文不是网页或截图。公开帖不写入本机模拟帖子库。

数据来自 [Mastodon 公开账号查询及帖子接口](https://docs.joinmastodon.org/methods/accounts/#statuses) 的 `mastodon.social` 节点。只取该节点已知的 Threads 公开联邦作者和公开本人帖子，并核对账号、ActivityPub 地址和 Threads 官方原帖地址。不请求私有接口，不读取 Cookie 或令牌，不需要 Meta 应用或账号。节点未找到作者时可显示无结果；这不代表 Threads 官网没有该账号。节点缓存可滞后或缺帖，结果不是账号时间线，也不保证纳入所有公开发布。当前仅显示文字、作者、日期及链接；不显示媒体、讨论、赞数，不支持全站关键词搜索、个性化流或任何账号操作。

## 开发联调

使用支持 `node:http.setGlobalProxyFromEnv` 的 Node.js 24，并确保下列代理是开发机现有、可信的本机代理。应用与中转固定使用独立调试端口 18950；不替换旧官方 API 试验的端口，不将服务开放到局域网。

```text
node tools/threads-data/federated-relay.mjs --proxy http://127.0.0.1:7897
hdc -t <准确的模拟器目标> rport tcp:18950 tcp:18950
```

签装候选后，在已连通的模拟器进行试读、翻页、返回发现、输入另一个公开联邦作者。如不再使用调试中转，停掉该中转，并以 `hdc -t <准确的模拟器目标> fport rm tcp:18950 tcp:18950` 移除这条规则。发布版应采用明确授权的节点及可审计 HTTPS 服务，不能把调试转发作为终端用户部署方式。

## 验收

Windows 经实际节点取得 `@threads` 和 `@mosseri` 各两页，每页 20 条，确认第二页游标向旧帖移动；API 26 手机模拟器实际渲染 `@threads` 真实公开帖正文及日期，末端追加第二页并用系统返回回到发现。未在平板或真机签装该候选，不把公开节点读通写成 Meta 官方 API 授权通过。
