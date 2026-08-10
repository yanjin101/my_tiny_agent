# openhands-serve

大脑介入通道 HTTP 常驻端点——主 agent（大脑）经 HTTP 长轮询读 openhands-client 被管会话事件、经 POST 命令操控。移植自参考源 `openhand_service/serve.ts` + `serve.test.ts`（参考源 = MYPI_REF），05 移植：复制实现 + 适配（03 门面签名、trace-recorder/mcp-config 裁剪、clientFactory 对齐 CLI）。

## 是什么

openhands-client 的**第二个消费方**（与 CLI 互补：CLI 临时命令即用即走，serve 常驻持续事件订阅 + 长轮询可观测性端点）。端点：`GET /api/status`（快照无副作用）/ `GET /api/events`（事件长轮询，环形缓冲 200 + 看门狗混合触发）/ `POST /api/command`（决策矩阵命令注册表分发）/ `POST /api/judge/check`（监督端点，subagent-bridge——监督者会话 + 任务书 + 提醒，plan 22）/ `GET /static/*`（观测页托管，D2 收编）/ `GET /api/sessions` + `GET /api/sessions/{id}/events`（观测面板消费层端点，投影壳 conversations API）。**纯适配层消费**（不做业务判定：无审批，无 trace 落盘；监督端点只组装提醒文本，判定权在主 agent）。**不是 LLM agent / 不是壳 / 不是小脑**。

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
├── types.ts       ← 模块类型单一事实源（ServeOptions/ServeServer/CommandHandler/BufferedEvent/JudgeCheckRequest）
├── serve.ts       ← startServe（HTTP 端点 + 事件缓冲环形 200 + waiters + 看门狗 + COMMANDS 9 命令 + 静态托管 + sessions/events 消费层端点 + 监督端点）
├── scripts/       ← 监督桥 bash（supervisor-bridge.sh：调监督端点 → 信号输出退出，plan 22）
├── static/        ← brain-dashboard.html（观测页，收编自壳静态目录，2026-08-10）
└── serve.test.ts  ← mock clientFactory + 真实 HTTP（port 0）+ fetch 断言（19 个 test）
```

## 核心 API

- `startServe(options)` —— 返回 `Promise<ServeServer>`（`{baseUrl, getClient, close}`）；起 HTTP 常驻端点
- `ServeOptions` —— `{stateDir, projectRoot?, staticDir?（默认 src/openhands-serve/static）, shellBaseUrl?（env SHELL_BASE_URL 兜底 127.0.0.1:8000）, port?（默认 17892）, host?（默认 127.0.0.1）, workflowRef?, clientFactory?, eventTimeoutMs?（默认 10s）, watchdogMs?（默认 30s）, log?}`
- 端点 —— `GET /api/status` / `GET /api/events?after=<seq>&timeout=<ms>` / `POST /api/command {name, args}` / `POST /api/judge/check {task?, session?}`（监督端点） / `GET /static/*`（观测页托管 + SHELL_BASE_URL 注入） / `GET /api/sessions`（会话列表，投影壳 conversations/search） / `GET /api/sessions/{id}/events`（历史事件，投影壳 events/search）
- 命令面（9）—— run / resume / pause / interrupt / abort / confirm / finish / cleanup / status
- 错误码 —— `ERR_OPENHANDS_SERVE_UNKNOWN_CMD` / `ERR_OPENHANDS_SERVE_NOT_FOUND` / `ERR_OPENHANDS_SERVE_COMMAND`（兜底；命令侧错误码原样透传）/ `ERR_OPENHANDS_SERVE_SESSIONS` / `ERR_OPENHANDS_SERVE_SESSION_EVENTS`（观测端点兜底）/ `ERR_SUBAGENT_BRIDGE_*`（监督端点，openhands-client 骨架错误码原样透传：SPAWN/SEND/TIMEOUT/SESSION_ERROR/TRANSPORT）/ `ERR_SUBAGENT_BRIDGE`（监督端点无 code 兜底——runSubagent 抛非 SubagentBridgeError 的未知错误时，2026-08-10 对抗式审查 💭-3）

## 监督桥（subagent-bridge）

**通用 subagent 模块首个业务 = 主 agent 自律监督**（plan 22）：主 agent `run_command` 后台启动监督桥 bash（kimi 宿主 detached task）→ bash 调本 serve 监督端点 → 端点在 serve 内跑监督者 kimi 会话（spawn/resume + 监督任务书 + 轮询结论，复用 openhands-client `runSubagent` 骨架）→ 有提醒：bash 输出退出 → 宿主 `<notification>` 注入主 agent loop（**原生事件驱动**，主 agent 不轮询不阻塞）→ 主 agent 感知后消费判断（判定权在主 agent）→ **处理后重启监督桥**。

**端点** `POST /api/judge/check`（body `{task?, session?}`）：
- `task` = 监督任务书（默认内置："你是监督者。检查主 agent 近期行为是否越界，有则输出提醒文本，无则输出空。"——具体越界边界后续迭代，首个场景通用化）
- `session` = 复用监督者会话（resume，kimi 历史累积监督标准；无 → 新 spawn）
- 返回 `{ok: true, data: {reminder?, judge_session}}`——`reminder` 有 = 该提醒（文本）；无 = 不打扰
- 错误：`{ok: false, code: ERR_SUBAGENT_BRIDGE_*, message}`（SPAWN/SEND/TIMEOUT/SESSION_ERROR/TRANSPORT——openhands-client 骨架错误码原样透传；无 code → 兜底 `ERR_SUBAGENT_BRIDGE`）

**监督桥脚本** `scripts/supervisor-bridge.sh`（SERVE_BASE_URL env 注入，默认 `http://127.0.0.1:17892`）：
- 有提醒 → `echo "SUPERVISOR_REMINDER: <提醒>"` + exit 0
- 无提醒 → 空输出 + exit 0
- 错误 → `echo "SUPERVISOR_ERROR: <错误>"` + exit 0（bash 只做"信号 → notification"传输，不承担监督判断——坑 53）

**🚨 重启义务（软约束，务必遵守）**：监督桥是**短命 task**（一轮一查）——主 agent **处理完提醒后必须重启监督桥**，否则失去监督（一轮提醒一轮监督）。重启义务已写入监督桥脚本头部注释。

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
