# AGENTS.md — HarmonyOS Threads 项目统一开发规范

> 适用于 **DSH、T3 Code（Claude Code / OpenCode / Antigravity）、Antigravity 桌面端、CodeArts** 等所有接入本仓库的 AI Agent。

## 1. 唯一有效工作目录与分工约定

- **当前开发真源**：`C:\tmp\threads-protocol-capture`（分支 `threads-protocol-capture`）。
  - 原始目录 `C:\Users\杰森\Documents\deepseek-harness\default-workspace\threads-harmony` 停留在旧提交 `893aa68`，**严禁用旧目录覆盖当前分支**。
  - 虽然目录名在 `C:\tmp` 下，但它仍是有效源码工作树，禁止当临时垃圾清理。
- **跨平台开工纪律**：
  1. 开工前只读本文件 + `STATUS.md` 顶部的「当前状态快照」，**不要通读根目录所有历史 `.md`**（省 Token、防过期信息误导）。
  2. **禁止在根目录再新增零散 `.md` 报告或方案文件**；每完成一轮有效改动，只更新 `STATUS.md` 顶部的当前状态快照，并如实区分「代码/单测通过」与「真机实测通过」。
  3. **T3 Code 负责**：架构拆解、多 Agent 写代码/重构/交叉 Code Review、Git Worktree 隔离开发与 Diff 审批。
  4. **DSH 负责**：依赖 DSH 专属插件（如 `dsh-harmony-dev`）及连机 `hdc`/真机交互调试任务。
  5. **串行边界**：同一业务分支不同时双端修改；连真机/模拟器调试（`hdc` / 签装）同一时间只允许 1 个 Agent 操作设备。

## 2. 核心目录与模块边界

| 路径 / 入口 | 职责与修改约束 |
|---|---|
| `app/` | 可构建的 HarmonyOS Stage 工程（包名 `com.tvtjiesen.threadsharmony`，compile/compatible/target SDK 均为 `26.0.0`，签名留空） |
| `app/entry/src/main/ets/entryability/EntryAbility.ets` → `pages/Timeline.ets` | 启动入口与主协调页。**注意：`Timeline.ets` 已超 2300 行，新功能禁止继续往里堆大段代码，必须拆到独立 `components/` 或 `model/`** |
| `app/entry/src/main/ets/components/`、`model/` | 原生 UI 组件与数据模型；官方公开只读入口在 `model/OfficialThreadsReader.ets` |
| `overlay/` | ArkWeb 页面维护源。**严禁同时手改两份副本**，必须经 `tools/sync-overlay.mjs` 预览审阅后再同步到 Stage 镜像 |
| `tools/threads-data/` | 数据适配、协议检查、官方开发中转（`official-dev-relay.mjs`）及测试 |
| `tools/`、`docs/`、`coordination/` | 构建/设备脚本、验证证据、固定版本交接回执 |

**能力边界（四者严禁混算）**：本机演示（仅存本机 Preferences/私有目录）、联邦公开阅读（三节点）、官方公开只读（依赖开发机 Chrome + 回环中转）、ArkWeb 入口相互独立，不得把本机演示或公开只读宣称为登录账号能力。**设备事实**：Pura X View 为阔直板手机，折叠/外屏验收不适用。

## 3. 构建、测试与调试命令

```powershell
# 1. Node 回归与格式检查（改代码后必跑）
node --test tools/*.test.mjs tools/threads-data/*.test.mjs
git diff --check

# 2. 固定提交的隔离 ArkTS 构建（纯 ASCII 临时路径，仅在副本对齐本地 SDK 26.0.1）
powershell -NoProfile -File tools/build-windows-arkts.ps1 -SourceSha <COMMIT_SHA>

# 3. 官方开发中转端口转发（须先核实准确设备号与调试授权）
hdc -t <准确设备号> rport tcp:18951 tcp:18951
```

> 注意：`build-windows-arkts.ps1` 结束后会清理临时工作树，若需交付未签名 HAP 须提前另行复制保留产物。

## 4. 绝对危险红线（严禁触碰）

1. **禁止未经授权的破坏性 Git 操作**：严禁 `git reset --hard`、`git checkout --`、`git restore`、`git clean -fdx`、强推（`--force`）或批量删除其他工作树。
2. **禁止擅自修改工程基础配置**：不得改仓库内 SDK 版本、包名、依赖清单或写入签名配置；不得覆盖或清理 E 盘独立签名工程、本机证书及设备已有数据。
3. **凭据与隐私零入库**：Cookie、令牌、私信内容、浏览器配置、原始 HAR、签名私钥（`.p12/.pfx`）及 `.hap` 产物**严禁进入仓库、日志或聊天**。
4. **网络与安全边界**：不得修改系统代理、安装根证书或关闭 TLS 校验；任何账号写操作（发帖/点赞/关注等）须有当次明确授权。
5. **证据实事求是**：单测/未签名编译通过 ≠ 真机验收通过；所有设备回执必须绑定精确源码 SHA。
