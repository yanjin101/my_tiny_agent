# openhands-serve

大脑介入通道 HTTP 常驻端点——主 agent（大脑）经 HTTP 长轮询读 openhands-client 被管会话事件、经 POST 命令操控。移植自参考源 `openhand_service/serve.ts` + `serve.test.ts`（参考源 = MYPI_REF），05 移植：复制实现 + 适配（03 门面签名、trace-recorder/mcp-config 裁剪、clientFactory 对齐 CLI）。

## 是什么

openhands-client 的**第二个消费方**（与 CLI 互补：CLI 临时命令即用即走，serve 常驻持续事件订阅 + 长轮询可观测性端点）。3 端点：`GET /api/status`（快照无副作用）/ `GET /api/events`（事件长轮询，环形缓冲 200 + 看门狗混合触发）/ `POST /api/command`（决策矩阵命令注册表分发）。**纯适配层消费**（不做业务判定：无审批，无 trace 落盘）。**不是 LLM agent / 不是壳 / 不是小脑**。

**定位（2026-08-08 spec 拍板）**：
- 命令分发 = **注册表**（`Record<string, CommandHandler>`，开闭原则：新增命令只加一项，分发零改动）
- **裁剪不背债**：trace-recorder（computer-use 链路消费端未移植）/ mcp-config（screen 外设未注册）/ allowPrefixes（审批在消费方判定层）——本次完全裁剪，不留死注入点
- client = **App 级无状态句柄**（serve 常驻需要持续 onEngine/onSignal 订阅；状态在 engine.state 文件 call 级恢复，无跨 run 状态累积）
- 零新依赖（node:http）；测试友好（port 0 随机 + clientFactory 注入）
- 与 CLI 壳共享状态目录（engine.state / engine.facts.jsonl）——serve 常驻、CLI 临时，可共存

## 模块结构

```
src/openhands-serve/
├── types.ts       ← 模块类型单一事实源（ServeOptions/ServeServer/CommandHandler/BufferedEvent）
├── serve.ts       ← startServe（HTTP 3 端点 + 事件缓冲环形 200 + waiters + 看门狗 + COMMANDS 9 命令）
└── serve.test.ts  ← mock clientFactory + 真实 HTTP（port 0）+ fetch 断言（6 个 test）
```

## 核心 API

- `startServe(options)` —— 返回 `Promise<ServeServer>`（`{baseUrl, getClient, close}`）；起 HTTP 常驻端点
- `ServeOptions` —— `{stateDir, projectRoot?, port?（默认 17892）, host?（默认 127.0.0.1）, workflowRef?, clientFactory?, eventTimeoutMs?（默认 10s）, watchdogMs?（默认 30s）, log?}`
- 端点 —— `GET /api/status` / `GET /api/events?after=<seq>&timeout=<ms>` / `POST /api/command {name, args}`
- 命令面（9）—— run / resume / pause / interrupt / abort / confirm / finish / cleanup / status
- 错误码 —— `ERR_OPENHANDS_SERVE_UNKNOWN_CMD` / `ERR_OPENHANDS_SERVE_NOT_FOUND` / `ERR_OPENHANDS_SERVE_COMMAND`（兜底；命令侧错误码原样透传）

## Scope 归属（05 移植）

| 组件 | Scope | 说明 |
|------|-------|------|
| HTTP Server + 事件缓冲（eventBuffer/waiters/seq） | **App**（进程） | 长轮询场景事件都在本进程，进程内环形 200 + waiters；close 唤醒全部 waiters 防悬挂 |
| OpenHandsClient 实例 | **App 级无状态句柄** | serve 常驻持有（持续事件订阅）；**无跨 run 状态**（状态在 engine.state 文件，每次 run call 级恢复，小脑一次性执行器语义）——持有实例 ≠ 状态泄漏（无 Map 累积） |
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
