# openhands-tools

cu_*/e2e_*/subagent_* 工具面（MCP server 形态）——大脑经 cu_* 控制小脑（brain-link）、主 agent 经 e2e_* 观测大脑闭环（e2e-mcp）、大脑经 subagent_* 委派 subagent（subagent-mcp，plan 23）。移植自参考源 `openhand_service/tools/`（参考源 = MYPI_REF），06 移植：复制实现 + 适配（硬编码路径 env 注入、SKILL.md 模板内联、brainClient 反模式消除、screen 链路裁剪）。

## 是什么

openhands-client 的**消费方形态**（与 CLI 命令面 / serve HTTP 通道互补）：**MCP 工具面**，agent 会话内直接调用。三个工具面：
- **brain-link**（cu_* 11 工具，手写 stdio MCP，零 SDK 依赖）：cerebellum 分区 10 个（cu_run 控制小脑 run / cu_abort / cu_resume / cu_pause / cu_interrupt / cu_confirm / cu_finish / cu_cleanup / cu_status / cu_get_events 长轮询）+ review 分区 1 个（cu_review 写 goal_memory 复盘，resolve 白名单防 `../` 逃逸）
- **e2e-mcp**（e2e_* 4 工具，官方 SDK MCP）：e2e_spawn（官方 goal 循环启动）/ e2e_observe（进度快照，无副作用）/ e2e_intervene（stop_goal/abort/finish，仅用户叫停）/ e2e_result（官方结论 + errHits 确定性验收 + 复盘确认）
- **subagent-mcp**（subagent_* 2 工具，官方 SDK MCP，plan 23）：subagent_start（**异步** spawn/复用 judge 实例 + 注入任务书即返 task_id=session_id）/ subagent_status（单次查询壳状态/结果，不挂起）——大脑委派 subagent 的入口，后端**直连 openhands-client（sessionOps）**（不经 serve HTTP：openhands-tools 只 import openhands-client 门面，依赖方向不反向）

**定位（2026-08-09 spec 拍板）**：
- **不注册到工具面**（computer-use 未注册拍板延续）——骨架 + 测试可跑，接入按需（subagent-mcp 由 service 管理 http 长驻 :8127，大脑会话 mcpServers 挂载）
- **screen 工具服务链路裁剪**（dispatch/digest/layout/screen-bridge 等 13 文件）——computer-use 链路核心，依赖未移植外设
- **SKILL.md 模板内联**（参考源读 computer-use 外部资产，本项目无）——泛化闭环协议常量
- **brainClient 反模式消除**：模块级 `let brainClient`（参考源自标反模式边缘）→ per-session keyed Map
- 硬编码路径全 env 注入（OH_BASE_URL/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR——no-user-path）

## 模块结构

```
src/openhands-tools/
├── types.ts              ← 模块类型单一事实源（ToolDef/BrainLinkServerOptions/ClientFactory + ENV 环境变量）
├── timeout.ts            ← withTimeout 超时包装（零依赖）
├── http-mcp.ts           ← MCP streamable-http 传输层（brain-link/e2e-mcp/subagent-mcp 共享；日志目录 env 注入）
├── brain-link.ts      ← cu_* 11 工具（手写 stdio JSON-RPC 2024-11-05；--http --port 8125 入口）
├── e2e-mcp.ts            ← e2e_* 4 工具（官方 SDK；per-session keyed client；--http --port 8126 入口）
├── subagent-mcp/         ← subagent_* 2 工具（官方 SDK；直连 sessionOps；--http --port 8127 入口，service 管理）
│   ├── subagent-mcp.ts      ← subagent_start/subagent_status（大脑委派 subagent，plan 23）
│   └── subagent-mcp.test.ts ← mock sessionOps 注入测试（注册/start 两路径/status 状态映射，12 用例）
├── brain-link.test.ts ← 虚拟 stdio PairIO 测试（工具面/白名单/越界，6 用例）
└── e2e-mcp.test.ts       ← mock client 注入测试（goalStart/errHits 三分支，12 用例）
```

## 工具描述（cu_* 11 个——brain-link，大脑↔小脑协作通道）

> brain-link = **大脑（被管会话）↔ 小脑（另一个被管会话）的协作通道**：大脑经 cu_* 驱动小脑执行 workflow、观测小脑进展、复盘沉淀。工具按 target 路由（cerebellum = 小脑控制分区；review = 复盘沉淀分区）。cu_* 无 LLM call——全部是对 OpenHandsClient 的确定性薄封装（读文件 + 调壳 API），LLM 执行在壳内被管会话。

### cerebellum 分区（控制小脑，10 个）

| 工具 | 用途 | 关键参数 |
|------|------|---------|
| `cu_run` | 驱动小脑执行 workflow（**读 workflow 文件内容注入 instruction**，不靠小脑自觉读文件——坑 59） | `workflow`（路径，必填）/ `instruction?` / `workDir?` / `model?` |
| `cu_abort` | 终止小脑当前执行（目标达成/确证失败后停止） | — |
| `cu_resume` | 恢复续跑（PAUSED/WAITING/STUCK → RUNNING） | `instruction?` |
| `cu_pause` | 暂停（RUNNING → PAUSED，等当前工具调用完成） | — |
| `cu_interrupt` | 打断当前步骤（等当前工具调用完成） | — |
| `cu_confirm` | 批准小脑的审批请求（WAITING → RUNNING） | `instruction?` |
| `cu_finish` | 完成收尾（通知壳小脑任务结束） | `reason?` |
| `cu_cleanup` | 清理小脑会话（释放资源） | — |
| `cu_status` | 查询小脑会话状态快照（8 态机） | — |
| `cu_get_events` | 长轮询小脑事件（after 游标，阻塞 ≤30s 有事件即返——**大脑判停滞的唯一通道**） | `after?` |

### review 分区（复盘沉淀，1 个）

| 工具 | 用途 | 关键参数 |
|------|------|---------|
| `cu_review` | 复盘沉淀写 goal_memory（坑记录/复盘审计——resolve 白名单防 `../` 逃逸） | `path`（goal_memory 下）/ `content` |

## 工具描述（e2e_* 4 个——e2e-mcp，主 agent 观测闭环）

> e2e-mcp = **主 agent 观测大脑闭环的工具面**：建大脑会话给 goal → 观测进度 → 用户叫停介入 → 收结论。主 agent 只挂本 MCP（看不到 cu_*/screen_*，约束工具面），裁判职责在官方 goal 循环 + errHits 确定性程序。

| 工具 | 用途 | 关键参数 |
|------|------|---------|
| `e2e_spawn` | 建大脑会话给 goal（官方 goal 循环启动，注入完整闭环指令） | `goal` / `acceptance`（验收标准，如"errHits 非空"）/ `workDir?` |
| `e2e_observe` | 大脑闭环进度快照（只观测，无副作用——不判停滞不介入） | `goalId?`（默认最近大脑会话） |
| `e2e_intervene` | 仅用户叫停时终止大脑闭环 | `action`（stop_goal/abort/finish）/ `reason?` |
| `e2e_result` | 收结论（官方 final_response + errHits 确定性验收 + 复盘确认） | `goalId?` |

## 工具描述（subagent_* 2 个——subagent-mcp，大脑委派 subagent）

> subagent-mcp = **大脑委派 subagent 的工具面**（MCP 版 runSubagent 入口，plan 23）：subagent_start spawn/复用 **judge 实例**（壳管控独立会话，审批可观测）并注入任务书**即返** task_id（= session_id）；等完成信号由大脑**后台 bash** 承担（kimi run bash 机制：bash 退出 → notification 注入大脑 loop——不实现轮询/长轮询逻辑，坑 44/53）；subagent_status 是 run() 内单次查询（不挂起）。后端直连 openhands-client（sessionOps）。

| 工具 | 用途 | 关键参数 |
|------|------|---------|
| `subagent_start` | **异步**委派 subagent（spawn/复用 judge 实例 + 注入任务书即返 task_id=session_id；生命周期归 serve/壳管） | `task`（任务书，必填）/ `session?`（复用会话 id） |
| `subagent_status` | 查询 subagent 状态（单次查询不挂起：finished → output / error / running） | `task_id`（必填） |

> 大脑 workflow：`subagent_start {task}` → `Bash(run_in_background=true)` 起后台 bash 等完成信号（bash 内 curl serve `GET /api/subagent/{task_id}` 单次查询 + while 循环定时轮询——一个监督者（steer）轮询多个执行者，plan 24）→ bash 退出 → notification 注入大脑 loop → 大脑感知 → `subagent_status`/处置结果 → 回传。两形态区别（CLI 版主 agent 自管 / MCP 版 serve·壳管）见 `src/openhands-serve/README.md`「大脑 subagent 委派」节。

## 核心 API

- `startBrainLinkServer({input?, output?, toolTimeoutMs?, goalMemoryRoot?})` —— 手写 stdio MCP server（虚拟流注入测试）
- `setClientFactory(factory)` + `handleCall(name, args)` —— e2e-mcp 工具分发（factory 注入测试 mock；注入时清 per-session Map）
- `setClientFactory(factory)` + `handleCall(name, args)` —— **subagent-mcp** 工具分发（直连 sessionOps；每次调用新建 client——无状态，不经状态机）
- `startSubagentMcpServer({input?, output?, clientFactory?})` —— subagent-mcp stdio MCP server（测试入口；--http --port 8127 由 service 管理）
- `startHttpMcpServer({port, name, tools, callTool})` —— streamable-http 长驻 server（每请求新建 McpServer，防连接复用）
- `withTimeout(p, ms, label)` —— 超时包装（TimeoutError）
- 环境变量：`OH_BASE_URL` / `OH_PROJECT_ROOT` / `OH_WORKDIR`（brain-link 工作目录，默认项目根）/ `OH_STATE_DIR`（默认 `{root}/.mypi/openhands`）/ `GOAL_MEMORY_ROOT`（默认 `{root}/.mypi/goal_memory`）/ `AUDITS_DIR` / `OH_CEREBELLUM_MCP_CONFIG`（screen 未移植默认不设）/ `OH_BRAIN_MCP_CONFIG` / `OPENHANDS_TOOLS_LOG_DIR`

## Scope 归属（06 移植）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例 | **App 级无状态句柄**（per-target/per-session） | brain-link 按 target（cerebellum）缓存；e2e-mcp 按 session_id keyed Map（插入顺序 = 最近） |
| brainClients Map（e2e-mcp） | **Session 级**（keyed by session_id） | 消除模块级 `let brainClient` 反模式；setClientFactory 注入时清空（测试隔离） |
| HTTP/stdio server | **App**（进程） | http 长驻（--http --port）；stdio 由壳 spawn |

## 依赖方向

只 import `src/openhands-client/index.ts`（门面）+ `@modelcontextprotocol/sdk` + `zod`（已装）；门面不反向 import（ESM 环消除）。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-tools.md`
- 设计：`project_develop_docs/designs/openhands-tools.md`
- 实施：`project_develop_docs/plans/06-openhands-tools.md`
- 参考源（参考源 = MYPI_REF）：`openhand_service/tools/ 工具面模块` / `e2e-mcp.ts` / `http-mcp.ts` / `timeout.ts` + 测试

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandstools-reviewer`（06 spec 决策表 + 已知坑）
- 文档/流程 → `openhandstools-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- （06 移植后记录——对抗式审查 new 实例，读 reviewer 文件注入知识，不 resume）
