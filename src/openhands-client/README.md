# openhands-client

OpenHands 消费层——mypi 侧消费 OpenHands 接口的**纯适配层**（壳 = OpenHands，小脑 = kimi acp）。移植自参考源 `openhand_service/` 核心（参考源 = MYPI_REF），定位修正（2026-08-08）：**适配层薄、判定权在消费方**。

## 是什么

复用 OpenHands SDK 状态机机制，为消费方（serve/CLI/cu_*/e2e_*）提供统一命令面。封装 OpenHands 接口（openhands-acp-agent-server）+ ACP 事件解析层（解析壳转发事件，不发起 ACP 调用）+ 会话状态机（8 态可观测性端点）。**不是 LLM agent / 不是壳 / 不是小脑**。

**定位（2026-08-08 用户拍板）**：
- 适配层**只做**：状态机 + 命令封装 + 事件透传（零业务判定）
- **判定权在消费方**：no_progress→STUCK / 审批 / escalate 解析在 `ToolStateTracker`（本模块的消费方判定层）
- 小脑 = **一次性执行器（call 级）**：每次 run 新建会话，不跨 run 复用
- 工具状态 = **工具自身持久化文件**（Agent 级分区，模式 = 大脑 goal_memory）

## 模块结构

```
src/openhands-client/
├── types.ts              ← 核心类型单一事实源（8 态枚举/Fact/EngineEvent/SignalEvent/ITransport/StateSnapshot）
├── state.ts              ← StateStore（engine.state 快照 autosave，call 级）
├── fact-log.ts           ← FactLog（engine.facts.jsonl，seq 续接）
├── phase.ts              ← PhaseGuard（resuming→live 双相位）
├── state-machine.ts      ← 8 态转换表 + validateTransition 强制
├── events.ts             ← EventBus（engine.* + Signal 双通道，订阅者异常隔离）
├── approval.ts           ← ApprovalPolicy（消费方可复用审批策略组件，不从门面导出）
├── transport.ts          ← ITransport + InMemoryTransport（骨架，测试用）
├── transport-openhands.ts ← OpenHandsTransport（真实壳：REST + WS 事件流，errorSource 标注）
├── commands.ts           ← OpenHandsClient（命令 + 事件透传 + escalate/notifyStuck 状态转换命令）
├── tool-state-tracker.ts ← ToolStateTracker（消费方判定层）+ ToolStateStore（工具状态文件，Agent 级）
├── index.ts              ← 门面 createOpenHandsClient + re-export（只核心，无 ESM 环）
└── *.test.ts             ← 状态机矩阵 / 命令全链路 / Transport 端点映射 / 判定层
```

## 核心 API

- `createOpenHandsClient({dir, workflowRef?, transport?})` —— 门面（dir 注入，call 级状态）；审批入口 = `ToolStateTrackerOptions.allowPrefixes`
- `OpenHandsClient` —— `run/resume/pause/interrupt/confirm/abort/finish/fork/navigate/cleanup/status` + `goalStart/Stop/Resume/list/result` + `escalate/notifyStuck`（消费方判定后驱动状态转换）+ `onEngine/onSignal`
- `ToolStateTracker(client, {toolsDir, allowPrefixes?, stuckThreshold?, transport?}, hooks)` —— 消费方判定器（no_progress 计数 → onStuck / escalate 解析 → onEscalate / 审批决策）
- `ToolStateStore` —— 工具状态文件（`{root}/.mypi/tools/<tool>/state.json + pitfalls.md + audits/`，Agent 级）
- `ITransport` —— 可插拔后端（InMemory 骨架 / OpenHandsTransport 真实壳，App 级复用）

## Scope 归属（2026-08-08 定位修正）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例 | **call 级** | 状态机快照（engine.state），每次工具调用新建/恢复，用完即弃 |
| ToolStateTracker | **call 级** | 判定中间状态（no_progress 计数），随一次 run |
| 工具状态文件（ToolStateStore） | **Agent 级** | keyed by 工具名，跨 session 存活（模式 = goal_memory） |
| ITransport 连接 | **App**（复用） | 无状态连接，消费方工厂持有单例注入 |
| ApprovalPolicy / Factory | **App** | 无状态配置/纯行为 |

## 依赖方向

门面 index.ts 只 re-export 核心（无 cli/serve/tool-service 反向引用，ESM 环消除）；基础层（types/state/fact-log/...）只依赖 types.ts；适配层不依赖消费方（判定经事件流上移）。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-client.md`
- 设计：`project_develop_docs/designs/openhands-client.md`
- 实施：`project_develop_docs/plans/03-openhands-locator-fix.md`
- 前序骨架：`project_develop_docs/plans/archive/openhands-client/02-openhands-client-core.md`（02 已归档）
- 全量模块（serve/CLI/cu_*/e2e_*/screen 工具服务）：参考源 = MYPI_REF，后续阶段按需移植

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandsclient-reviewer`（whenToUse 自动选）
- 文档/流程 → `openhandsclient-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- `agent-7`（2026-08-08，03-openhands-locator-fix 代码/spec 对照审查）——**审查一律 new 实例**（读 `openhandsclient-reviewer` 注入知识，不 resume——resume 实例带"审过"预设对抗衰减，2026-08-09 拍板）；实例 id 仅供追溯，03 发现已固化在 agent 文件"已知坑"节
