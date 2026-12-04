# Threads 官方 API · 历史开发联调

当前候选的原生入口使用[公开联邦数据](native-federated-threads.md)，不需要或接收 Meta 令牌。本文仅记录早期开发接口。不要用测试人员角色代替用途许可：实查 Meta 后台，这个消费者客户端用途未获 `threads_basic`、`threads_keyword_search` 或 `threads_profile_discovery` 的许可；本候选不做带授权查询或发帖。

这不是账号首页或关注流，也不是网页登录接管。只使用 [Meta 的 Threads API 官方集合](https://www.postman.com/meta/threads/collection/dht3nzz/threads-api) 中的 `/keyword_search`（按近期排序）和 `/profile_posts`（完整公开用户名）；以[固定的官方导出](https://github.com/fbsamples/threads_api/blob/dacb6b6b1aa123bc7a2ac805552cc01aeb93e488/postman/threads-api.postman_collection.json)为端点依据。关键词需要 `threads_basic` 和 `threads_keyword_search`；用户名查询需要 `threads_basic` 和 `threads_profile_discovery`。具体可用能力仍按 Meta 应用状态和批准权限决定。此次没有申请授权或领取凭据，也不读取网页登录会话。

## 本机调试

1. 从仓库根目录运行 `node tools/threads-data/dev-relay.mjs --check-network --proxy http://127.0.0.1:7897`。代理地址示例指开发机**已有且信任**的本机 HTTP 代理；能直连则去掉 `--proxy`。代理模式使用当前 Node.js 24 LTS 的内置支持，只修改此 Node 进程的出网，不改系统或应用代理。该检查不使用令牌；`reachable:true` 与 `authorization_required` 表示收到 Meta 授权要求，**不是读到真实数据**。
2. 在 [Meta 开发者控制台](https://developers.facebook.com/apps/) 用具有权限的 Threads 应用按[官方授权指南](https://developers.facebook.com/docs/threads/get-started/get-access-tokens-and-permissions/)取得访问令牌。在自己受信任的终端把令牌注入子进程的 `THREADS_ACCESS_TOKEN`；不要贴到聊天、命令历史、源码、安装包、截图或日志。用同一代理参数运行 `node tools/threads-data/dev-relay.mjs --check-access --proxy http://127.0.0.1:7897`，逐项验证账号、关键词、公开用户查询，只报告状态与条数，不输出账号 ID、令牌或帖子。`unconfigured` 是未配置或格式无效，`unauthorized` 是 Meta 未接受令牌，`permission` 是 Meta 拒绝该操作。零条但成功不等于已显示真实帖子。
3. 运行 `node tools/threads-data/dev-relay.mjs --proxy http://127.0.0.1:7897`（直连同样省略代理参数），只对自己的调试设备建立回环转发：`hdc -t <设备号> rport tcp:18948 tcp:18948`。在「搜索 → Threads 公开内容 · 开发联调」验证真实结果和原帖链接。无令牌时，合法请求返回 `503` 与 `{"error":"unconfigured"}`，也可以验证回环接通。同机本地程序可访问中转；Host 与来源检查不是用户身份认证。不要改为对局域网或公网监听，不要把中转当生产服务。
4. 完成后用 `hdc -t <设备号> fport rm tcp:18948 tcp:18948` 只清理这条转发，关闭中转和受信任的临时终端。

### Windows 本机注入（可选示例）

在受信任的 PowerShell 窗口、仓库根目录操作。把令牌贴在隐藏输入提示中，不要拼进命令。启动后保持此终端打开，应用端验完用 Ctrl+C 停止。直连可用时去掉两处 `--proxy` 参数。

```powershell
$secret = Read-Host 'Threads access token' -AsSecureString
$buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
  $env:THREADS_ACCESS_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer)
  node tools/threads-data/dev-relay.mjs --check-access --proxy http://127.0.0.1:7897
  if ($LASTEXITCODE -eq 0) {
    node tools/threads-data/dev-relay.mjs --proxy http://127.0.0.1:7897
  }
} finally {
  Remove-Item Env:THREADS_ACCESS_TOKEN -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
  $secret.Dispose()
}
```

## 已实现的范围

界面显示作者、正文、日期及可用的官方原帖链接；支持按页读取，原帖交给系统打开。没有媒体下载、帖子写入、账号同步，也不把官方结果存进本机时间线。中转只允许固定 Meta 端点和 GET，禁止重定向；向界面仅输出筛选过的数据和固定错误码。网络或授权不足时不使用示例帖冒充真实结果。

手机模拟器已通过回环转发看到未配置授权的提示。另用显式标注、完全离线的测试数据验证了关键词结果显示、分页和公开用户名查询；测试数据不包含在安装包中，也不是中转的默认行为。

下一页出错时保留已加载帖子和游标，重试入口在列表末尾；切换查询或模式会清除旧结果与错误，旧请求不会覆盖当前列表。

2026-11-28 较早的无凭据探测：本机 Windows 直连官网与 `graph.threads.com/me` 仍为 curl 28、HTTP 000；现有系统回环代理返回 CONNECT 200，但目标 TLS 随即失败（curl 35、HTTP 000）。同机直连 Microsoft 控制域返回 200。未修改系统或应用代理，未启动中转；这些结果只描述该次测试路径，不说明其他设备不可达或 Meta 授权失败。没有成功读取真实帖子。

2026-11-29：开发机现有回环代理可访问官网（HTTP 200）。无凭据的 `/me`、`/keyword_search`、`/profile_posts` 均由 Meta 返回 HTTP 400 / OAuthException 190。实际中转使用的 Node 默认直连探测超时，显式启用同一代理后能收到该授权响应。证据止于网络可达、缺少有效授权；未登录或发起带授权查询，原生列表还没有读取到真实 Meta 数据。
