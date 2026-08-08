# openhands-tools

cu_*/e2e_* 工具面（MCP server 形态）——大脑经 cu_* 控制小脑（brain-control）、主 agent 经 e2e_* 观测大脑闭环（e2e-mcp）。移植自参考源 `openhand_service/tools/`（参考源 = MYPI_REF），06 移植：复制实现 + 适配（硬编码路径 env 注入、SKILL.md 模板内联、brainClient 反模式消除、screen 链路裁剪）。

## 是什么

openhands-client 的**第三个消费方形态**（与 CLI 命令面 / serve HTTP 通道互补）：**MCP 工具面**，agent 会话内直接调用。两个工具面：
- **brain-control**（cu_* 11 工具，手写 stdio MCP，零 SDK 依赖）：cerebellum 分区 10 个（cu_run 控制小脑 run / cu_abort / cu_resume / cu_pause / cu_interrupt / cu_confirm / cu_finish / cu_cleanup / cu_status / cu_get_events 长轮询）+ review 分区 1 个（cu_review 写 goal_memory 复盘，resolve 白名单防 `../` 逃逸）
- **e2e-mcp**（e2e_* 4 工具，官方 SDK MCP）：e2e_spawn（官方 goal 循环启动）/ e2e_observe（进度快照，无副作用）/ e2e_intervene（stop_goal/abort/finish，仅用户叫停）/ e2e_result（官方结论 + errHits 确定性验收 + 复盘确认）

**定位（2026-08-09 spec 拍板）**：
- **不注册到工具面**（computer-use 未注册拍板延续）——骨架 + 测试可跑，接入按需
- **screen 工具服务链路裁剪**（dispatch/digest/layout/screen-bridge 等 13 文件）——computer-use 链路核心，依赖未移植外设
- **SKILL.md 模板内联**（参考源读 computer-use 外部资产，本项目无）——泛化闭环协议常量
- **brainClient 反模式消除**：模块级 `let brainClient`（参考源自标反模式边缘）→ per-session keyed Map
- 硬编码路径全 env 注入（OH_BASE_URL/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR——no-user-path）

## 模块结构

```
src/openhands-tools/
├── types.ts              ← 模块类型单一事实源（ToolDef/BrainControlServerOptions/ClientFactory + ENV 环境变量）
├── timeout.ts            ← withTimeout 超时包装（零依赖）
├── http-mcp.ts           ← MCP streamable-http 传输层（brain-control/e2e-mcp 共享；日志目录 env 注入）
├── brain-control.ts      ← cu_* 11 工具（手写 stdio JSON-RPC 2024-11-05；--http --port 8125 入口）
├── e2e-mcp.ts            ← e2e_* 4 工具（官方 SDK；per-session keyed client；--http --port 8126 入口）
├── brain-control.test.ts ← 虚拟 stdio PairIO 测试（工具面/白名单/越界，6 用例）
└── e2e-mcp.test.ts       ← mock client 注入测试（goalStart/errHits 三分支，12 用例）
```

## 核心 API

- `startBrainControlServer({input?, output?, toolTimeoutMs?, goalMemoryRoot?})` —— 手写 stdio MCP server（虚拟流注入测试）
- `setClientFactory(factory)` + `handleCall(name, args)` —— e2e-mcp 工具分发（factory 注入测试 mock；注入时清 per-session Map）
- `startHttpMcpServer({port, name, tools, callTool})` —— streamable-http 长驻 server（每请求新建 McpServer，防连接复用）
- `withTimeout(p, ms, label)` —— 超时包装（TimeoutError）
- 环境变量：`OH_BASE_URL` / `OH_PROJECT_ROOT` / `OH_WORKDIR`（brain-control 工作目录，默认项目根）/ `OH_STATE_DIR`（默认 `{root}/.mypi/openhands`）/ `GOAL_MEMORY_ROOT`（默认 `{root}/.mypi/goal_memory`）/ `AUDITS_DIR` / `OH_CEREBELLUM_MCP_CONFIG`（screen 未移植默认不设）/ `OH_BRAIN_MCP_CONFIG` / `OPENHANDS_TOOLS_LOG_DIR`

## Scope 归属（06 移植）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例 | **App 级无状态句柄**（per-target/per-session） | brain-control 按 target（cerebellum）缓存；e2e-mcp 按 session_id keyed Map（插入顺序 = 最近） |
| brainClients Map（e2e-mcp） | **Session 级**（keyed by session_id） | 消除模块级 `let brainClient` 反模式；setClientFactory 注入时清空（测试隔离） |
| HTTP/stdio server | **App**（进程） | http 长驻（--http --port）；stdio 由壳 spawn |

## 依赖方向

只 import `src/openhands-client/index.ts`（门面）+ `@modelcontextprotocol/sdk` + `zod`（已装）；门面不反向 import（ESM 环消除）。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-tools.md`
- 设计：`project_develop_docs/designs/openhands-tools.md`
- 实施：`project_develop_docs/plans/06-openhands-tools.md`
- 参考源（参考源 = MYPI_REF）：`openhand_service/tools/brain-control.ts` / `e2e-mcp.ts` / `http-mcp.ts` / `timeout.ts` + 测试

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandstools-reviewer`（06 spec 决策表 + 已知坑）
- 文档/流程 → `openhandstools-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- （06 移植后记录——对抗式审查 new 实例，读 reviewer 文件注入知识，不 resume）
