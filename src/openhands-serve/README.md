# openhands-serve

大脑介入通道 HTTP 常驻端点——主 agent（大脑）经 HTTP 长轮询读 openhands-client 被管会话事件、经 POST 命令操控。移植自参考源 `openhand_service/serve.ts` + `serve.test.ts`（参考源 = MYPI_REF），05 移植：复制实现 + 适配（03 门面签名、trace-recorder/mcp-config 裁剪、clientFactory 对齐 CLI）。

## 是什么

openhands-client 的**第二个消费方**（与 CLI 互补：CLI 临时命令即用即走，serve 常驻持续事件订阅 + 长轮询可观测性端点）。端点：`GET /api/status`（快照无副作用）/ `GET /api/events`（事件长轮询，环形缓冲 200 + 看门狗混合触发）/ `POST /api/command`（决策矩阵命令注册表分发）/ `POST /api/steer/check`（监督端点，subagent-bridge——监督者会话 + 任务书 + 提醒，plan 22；plan 25 从 judge 命名解耦——steer = 监督纠偏，judge = 验证裁决）/ `POST /api/subagent/start` + `GET /api/subagent/{task_id}`（异步 subagent 委派端点，brain-subagent——spawn/复用 judge 实例 + 任务书即返 task_id / 查询状态·结果，**单次查询立即返**——plan 24 去挂起，定时轮询由调用方 bash 承担，plan 23/24）/ `GET /static/*`（观测页托管，D2 收编）/ `GET /api/sessions` + `GET /api/sessions/{id}/events`（观测面板消费层端点，投影壳 conversations API）。**纯适配层消费**（不做业务判定：无审批，无 trace 落盘；监督端点只组装提醒文本，判定权在主 agent；subagent 端点只做"spawn + 注入任务书 + 查状态"，任务执行/判定在壳会话与大脑）。**不是 LLM agent / 不是壳 / 不是小脑**。

**定位（2026-08-08 spec 拍板 + 2026-08-10 观测页收编）**：
- 命令分发 = **注册表**（`Record<string, CommandHandler>`，开闭原则：新增命令只加一项，分发零改动）
- **裁剪不背债**：trace-recorder（computer-use 链路消费端未移植）/ mcp-config（screen 外设未注册）/ allowPrefixes（审批在消费方判定层）——本次完全裁剪，不留死注入点
- client = **App 级无状态句柄**（serve 常驻需要持续 onEngine/onSignal 订阅；状态在 engine.state 文件 call 级恢复，无跨 run 状态累积）
- 零新依赖（node:http）；测试友好（port 0 随机 + clientFactory 注入）
- 与 CLI 壳共享状态目录（engine.state / engine.facts.jsonl）——serve 常驻、CLI 临时，可共存
- **观测页收编（2026-08-10 D2 推翻）**：brain-dashboard.html 从壳静态目录收进本项目 `static/`（前端资产归本项目）；REST 经 serve 消费层端点（复用 openhands-client 调壳，不反代）；WS 直连壳（浏览器 WebSocket 不受 CORS 限制 + 壳无 Origin 校验）

## 模块结构

```
src/openhands-serve/
├── types.ts       ← 模块类型单一事实源（ServeOptions/ServeServer/CommandHandler/BufferedEvent/SteerCheckRequest/SubagentStartRequest/SubagentStatusData）
├── serve.ts       ← startServe（HTTP 端点 + 事件缓冲环形 200 + waiters + 看门狗 + COMMANDS 9 命令 + 静态托管 + sessions/events 消费层端点 + 监督端点 + 异步 subagent 端点）
├── scripts/       ← 监督桥 bash（supervisor-bridge.sh：调监督端点 → 信号输出退出，plan 22）
├── static/        ← brain-dashboard.html（观测页，收编自壳静态目录，2026-08-10）
└── serve.test.ts  ← mock clientFactory + 真实 HTTP（port 0）+ fetch 断言（33 个 test：原 19 + 异步 subagent 端点 + 监督桥 v2 轮询/检查/会话复用）
```

## 核心 API

- `startServe(options)` —— 返回 `Promise<ServeServer>`（`{baseUrl, getClient, close}`）；起 HTTP 常驻端点
- `ServeOptions` —— `{stateDir, projectRoot?, staticDir?（默认 src/openhands-serve/static）, shellBaseUrl?（env SHELL_BASE_URL 兜底 127.0.0.1:8000）, port?（默认 17892）, host?（默认 127.0.0.1）, workflowRef?, clientFactory?, eventTimeoutMs?（默认 10s）, watchdogMs?（默认 30s）, log?}`
- 端点 —— `GET /api/status` / `GET /api/events?after=<seq>&timeout=<ms>` / `POST /api/command {name, args}` / `POST /api/steer/check {task?, session?}`（监督端点，plan 25 从 judge 命名解耦——steer = 监督纠偏） / `POST /api/subagent/start {task, session?}` + `GET /api/subagent/{task_id}`（异步 subagent 委派端点，plan 23；GET 单次查询立即返——plan 24 去挂起，定时轮询由调用方 bash 承担） / `GET /static/*`（观测页托管 + SHELL_BASE_URL 注入） / `GET /api/sessions`（会话列表，投影壳 conversations/search） / `GET /api/sessions/{id}/events`（历史事件，投影壳 events/search）
- 命令面（9）—— run / resume / pause / interrupt / abort / confirm / finish / cleanup / status
- 错误码 —— `ERR_OPENHANDS_SERVE_UNKNOWN_CMD` / `ERR_OPENHANDS_SERVE_NOT_FOUND` / `ERR_OPENHANDS_SERVE_COMMAND`（兜底；命令侧错误码原样透传）/ `ERR_OPENHANDS_SERVE_SESSIONS` / `ERR_OPENHANDS_SERVE_SESSION_EVENTS`（观测端点兜底）/ `ERR_OPENHANDS_SERVE_SUBAGENT_TASK`（异步 subagent 端点参数校验；timeout 校验码已随去挂起移除——plan 24）/ `ERR_SUBAGENT_BRIDGE_*`（监督端点 + 异步 subagent 端点，openhands-client 骨架错误码原样透传：SPAWN/SEND/TIMEOUT/SESSION_ERROR/TRANSPORT）/ `ERR_SUBAGENT_BRIDGE`（监督端点无 code 兜底——runSubagent 抛非 SubagentBridgeError 的未知错误时，2026-08-10 对抗式审查 💭-3）

## 监督桥（subagent-bridge）

**通用 subagent 模块首个业务 = 主 agent 自律监督**（plan 22，plan 24 演进）：主 agent `run_command` 后台启动监督桥 bash（kimi 宿主 detached task）→ bash 定时轮询/检查 → 有提醒输出退出 → 宿主 `<notification>` 注入主 agent loop（**原生事件驱动**，主 agent 不轮询不阻塞）→ 主 agent 感知后消费判断（判定权在主 agent）→ **处理后重启监督桥**。

**plan 24 演进（2026-08-10 用户拍板）**：
- **去超时定时轮询**：serve `GET /api/subagent/{task_id}` 去掉 timeout 有界挂起，改**单次查询立即返**——定时轮询由监督桥 bash 承担（while 循环 + sleep 间隔），支持**多 task_id**（一个监督者（steer）轮询多个 agent 执行者，处理完一个继续下一个）
- **监督者会话复用**：bash 持久化监督者 session_id（第一次 spawn 记录到 `.mypi/temp/supervisor-session`，后续复用——**单实例**，壳会话不堆积，kimi 历史累积监督标准）
- **监督者证据软约束**：监督任务书写明"你有 trace 工具（bash mytiny-trace / read .mypi/traces/），先检查主 agent 近期行为（trace/事件）作证据，再判定是否越界"——**serve 不注入证据，监督者自取**

**端点** `POST /api/steer/check`（body `{task?, session?}`；**plan 25 从 judge 命名解耦——`judge` = 验证裁决**（openhands-cli judge 命令：trace 唯一证据 + verdict JSON，语义保留）；**`steer` = 监督纠偏**（本端点 + 监督桥：提醒文本，语义从 judge 拆分））：
- `task` = 监督任务书（默认内置："你是监督者。你有 trace 工具（bash mytiny-trace / read .mypi/traces/），先检查主 agent 近期行为（trace/事件）作证据，再判定是否越界——有则输出提醒文本，无则输出空。"——证据软约束：监督者自取证据，serve 不注入）
- `session` = 复用监督者会话（resume，kimi 历史累积监督标准；无 → 新 spawn）
- 返回 `{ok: true, data: {reminder?, steer_session}}`——`reminder` 有 = 该提醒（文本）；无 = 不打扰
- 错误：`{ok: false, code: ERR_SUBAGENT_BRIDGE_*, message}`（SPAWN/SEND/TIMEOUT/SESSION_ERROR/TRANSPORT——openhands-client 骨架错误码原样透传；无 code → 兜底 `ERR_SUBAGENT_BRIDGE`）

**监督桥脚本** `scripts/supervisor-bridge.sh`（SERVE_BASE_URL env 注入，默认 `http://127.0.0.1:17892`），两种模式：
- **轮询模式**（默认，plan 24 新能力）：`bash supervisor-bridge.sh <task_id> [...]`（或 `TASK_IDS="a b c"` env）——对每个 task_id 循环查询 `GET /api/subagent/{task_id}`（单次查询立即返）：
  - `running` → sleep `POLL_INTERVAL`（默认 30s）后继续轮询
  - `finished` + 输出非空 → `echo "SUPERVISOR_REMINDER: <task_id>: <output>"` + **重启提醒行**；空输出 → 不打扰
  - `error` → `echo "SUPERVISOR_ERROR: <task_id>: <错误>"`
  - 处理完一个继续下一个；全部完成 exit 0（bash 只做"信号 → notification"传输，不承担监督判断——坑 53）
- **检查模式**（`--check [session_id]`，plan 22 原始形态保留）：调 `POST /api/steer/check` 一次等结论 → 有提醒 `SUPERVISOR_REMINDER` + 重启提醒行 / 无提醒空输出 / 错误 `SUPERVISOR_ERROR`
- **会话复用（检查模式）**：第一次 spawn（无 session 记录）→ 返回的 `steer_session` 持久化到 `SUPERVISOR_SESSION_FILE`（默认 `.mypi/temp/supervisor-session`）→ 后续复用该 session 调 `/api/steer/check {session}`（env `SUPERVISOR_SESSION` / 文件 / `--check` 参数三路，单实例）

**🚨 重启义务（软约束，务必遵守，双落点）**：监督桥是**短命 task**（一轮一查）——主 agent **处理完提醒后必须重启监督桥**，否则失去监督（一轮提醒一轮监督 = 持续监督的实现）。重启义务两个落点：
1. **启动时**：监督桥脚本头部注释 + 本节（主 agent 启动监督桥时看到）
2. **处置后（notification 内容）**：监督桥脚本输出提醒时**附加重启提醒行**——"若可能继续犯错，请重新使用 **subagent CLI** 启动监督（监督不中断）"——主 agent 处置 notification 后看到，不会忘

**重启措辞分别对应（不混写）**：
- **主 agent 自律监督**（监督桥 = CLI 版 runSubagent，steer 语义）→ 重启用 **subagent CLI**（重新启动监督桥 bash——steer 监督端点，plan 25；`openhands-cli judge` 是验证裁决命令，不属监督重启路径）
- **大脑侧监督**（MCP 版 runSubagent，subagent-mcp :8127）→ 重启用 **subagent MCP**（`subagent_start` 重新委派监督）

## 大脑 subagent 委派（brain-subagent）

**通用 subagent 模块第二个业务 = 大脑委派 subagent**（plan 23）：壳内被管大脑会话在 run() 内经 **subagent MCP 工具**（`subagent_start`/`subagent_status`，subagent-mcp server :8127）委派 **judge 实例**（壳 spawn 独立 kimi 会话——agent-server 统一管控：生命周期 + 审批 + 事件流全程可观测），拿 `task_id`（= session_id）→ 起后台 bash 等完成信号 → notification 注入大脑 loop → 处置结果回传。**任务执行/判定在壳会话与大脑**——serve 异步端点只做"spawn/复用 + 注入任务书即返 task_id"和"查状态/结果"。

**serve 异步端点**（大脑委派的通用 HTTP 入口——subagent MCP server 直连 openhands-client 不经本端点，本端点给 bash curl / 脚本用）：
- `POST /api/subagent/start`（body `{task, session?}`）——无 session → newSession（spawn judge 实例）；有 → 复用 → sendMessage 注入任务书 → **立即返回** `{task_id: session_id, session_id}`（后台跑由壳会话承担，serve 不持后台任务——状态直查壳，无 App 级 task 表）
- `GET /api/subagent/{task_id}`——**查询接口（单次查询立即返，plan 24 去挂起）**：finished → finalResponse 读 output 返回 `{status:"finished", output, session_id}`；终态非 finished → `{status:"error"}`；未完成 → `{status:"running"}`。**本端点不做有界挂起**（timeout 参数已移除）——定时轮询由调用方 bash 承担（监督桥 while 循环，一个监督者（steer）轮询多个执行者；bash 退出 → notification 注入大脑 loop）
- 错误码：复用 `ERR_SUBAGENT_BRIDGE_*`（SPAWN/SEND/TRANSPORT——runSubagent 骨架已定义；查询路径 status/finalResponse 抛错 → TRANSPORT）；task 参数校验 → `ERR_OPENHANDS_SERVE_SUBAGENT_TASK`（timeout 校验码随去挂起移除——plan 24）

**大脑 workflow（使用规范）**：

```
大脑 run() 内:
  1. subagent_start {task: "<任务书>"} → {task_id, session_id}
     （MCP 工具面 subagent-mcp：直连 openhands-client sessionOps——spawn/复用 judge 实例 + 注入任务书即返）
  2. Bash(run_in_background=true) 起后台 bash 等完成信号（bash 内部 curl serve 查询接口
     GET /api/subagent/{task_id} 单次查询 + while 循环定时轮询——kimi run bash 机制自带
     "bash 退出 → notification 注入大脑 loop"——**不要自己长轮询/挂起等待**，坑 44/53）
  3. 大脑感知 notification（原生 task）→ subagent_status 或处置结果 → 回传
     （notification turn 对 agent-server 隐形——大脑须显式回传结果，壳/主 agent 才能感知）
```

**runSubagent 两形态区别（2026-08-10 用户拍板登记）**——两形态**都是异步**（后台执行 + 事件驱动通知），感知机制 = kimi run bash 原生能力（Bash(run_in_background=true) 等信号 → notification 注入 loop，非本项目代码）；**区别维度 = subagent 生命周期谁管理**：

| 形态 | 生命周期归属 | 载体 | task_id | 用途 |
|------|-------------|------|---------|------|
| **CLI 版（主 agent 管理）** | **主 agent 自己管**（发起/等待/消费/重启——监督桥重启义务 = 主 agent 管） | openhands-cli judge / bash curl serve 端点 | 无（主 agent 自己持有上下文） | 主 agent 手动验证 / 监督桥 |
| **MCP 版（serve/壳管理）** | **serve（openhands-cli 体系）/壳管**（task_id 在 serve/壳侧，大脑只消费） | subagent MCP server（subagent_start/status） | task_id = session_id（壳会话，agent-server 管理） | **大脑委派 subagent** |

> 两形态共享 runSubagent 骨架（会话 spawn/复用 + 任务书 + 结论）；区别在生命周期归属（主 agent 自管 vs serve/壳管）与 task 标识（无 id vs session_id）。**大脑用 MCP 版（带 task_id）**——judge 实例由 agent-server 管理，会话需 id 追踪。MCP 版后端 = 直连 openhands-client（sessionOps），不经 serve HTTP（openhands-tools 只 import openhands-client 门面，依赖方向不反向；serve 异步端点保留给 bash curl/通用入口）。

**审批可观测**：judge 实例是**壳会话**——其 request_permission/事件流经壳可见（agent-server 统一管理，既有能力）；大脑不直接用 kimi 原生 subagent（临时实例不受壳管控、审批不可见——用户拍板 A 方案）。

## Scope 归属（05 移植）

| 组件 | Scope | 说明 |
|------|-------|------|
| HTTP Server + 事件缓冲（eventBuffer/waiters/seq） | **App**（进程） | 长轮询场景事件都在本进程，进程内环形 200 + waiters；close 唤醒全部 waiters 防悬挂 |
| OpenHandsClient 实例 | **App 级无状态句柄** | serve 常驻持有（持续事件订阅）；**无跨 run 任务状态累积**（状态在 engine.state 文件——任务状态每轮恢复、会话身份跨 run 复用，小脑会话复用语义）——持有实例 ≠ 状态泄漏（无 Map 累积） |
| 命令注册表 COMMANDS | **App** | 静态 Record，无可变状态 |

## 依赖方向

只 import `src/openhands-client/index.ts`（门面）；门面不反向 import（ESM 环消除，03 决策继承）。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-serve.md`
- 设计：`project_develop_docs/designs/openhands-serve.md`
- 实施：`project_develop_docs/plans/05-openhands-serve.md`
- 参考源（参考源 = MYPI_REF）：`openhand_service/serve.ts` / `serve.test.ts`

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandsserve-reviewer`（05 spec 决策表 + 已知坑）
- 文档/流程 → `openhandsserve-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- （05 移植后记录——对抗式审查 new 实例，读 reviewer 文件注入知识，不 resume；实例 id 仅供追溯）
