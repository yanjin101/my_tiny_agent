# Spec: openhands-client（OpenHands 消费层核心骨架）

> 创建日期: 2026-08-08 02:45
> 场景: 01-agent-core-port 完成后，用户拍板移植 OpenHands 消费层（参考源约定原为"不移植外设"，本次改）。范围确认为**仅核心可测骨架**——OpenHandsClient 核心（8 命令 + 状态机 + 读写模型 + 审批 + 可插拔 Transport）+ 测试；serve/CLI/cu_*/e2e_*/screen 工具服务本次不做。
> 迁移标注（2026-08-08）：本文由旧 mypi `specs/modules/openhands-client.md` 更新（参考源 = MYPI_REF）。旧文描述全量模块（含 screen 工具服务 / serve / computer_use 工具）——保留为历史参考；本次范围 = 核心骨架，后续阶段按需扩展。

## 模块定位

**openhands-client = 消费 OpenHands 接口的层**（对齐 OpenHands 术语：RemoteConversation / consumer / client）——封装 OpenHands 接口（openhands-acp-agent-server）+ ACP 事件解析层（解析壳转发的 ACP 事件，不发起 ACP 调用）+ 业务逻辑（workflow 注入 / 事件消费 / 审批决策）。

- **不是 LLM agent**（程序模块）
- **不是壳**（壳 = OpenHands，管理被管会话）
- **不是小脑**（小脑 = kimi agent runtime，被管 agent）

## 功能范围（本次 = 核心可测骨架）

### 什么要做

- **8 态状态机**（idle/running/paused/waiting_for_confirmation/finished/error/stuck/deleting）+ `validateTransition` 强制转换表
- **控制面命令**（OpenHandsClient）：run/resume/pause/interrupt/confirm/abort/finish/fork/navigate/cleanup/status + goalStart/goalStop/goalResume/list/result
- **读写模型**：StateStore（`engine.state` 快照 autosave）+ FactLog（`engine.facts.jsonl`，seq 续接）+ PhaseGuard（resuming→live 双相位）
- **事件流**：EventBus（engine.* 事件 + Signal 双通道，订阅者异常隔离）
- **审批决策（消费方）**：判定权在消费方——ToolStateTracker 白名单审批（approve_always / reject）；`ApprovalPolicy`（approval.ts）已归档 2026-08-12（plan 36 死代码处置：零生产消费方，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`）
- **可插拔 Transport**：ITransport 抽象 + InMemoryTransport 骨架（测试用）+ OpenHandsTransport（真实壳 REST/WS 连接，端点取证照抄）
- **门面**：`createOpenHandsClient({dir, workflowRef?, transport?})`——dir 注入（不硬编码路径）；审批入口 = 消费方 `ToolStateTrackerOptions.allowPrefixes`（判定权在消费方，2026-08-08）

### 什么不做（Out of Scope，本次明确不做）

- serve.ts（大脑介入 HTTP 通道，:17892）
- cli.ts / cli-main.ts（控制面 CLI）
- brain-link.ts（cu_* 工具面）/ e2e-mcp.ts + http-mcp.ts（e2e_* 工具面）
- tools/ 全部（screen 工具服务：screen-bridge/dispatch/digest/server/throttle/timeout/mcp-client/layout/entry）
- trace-recorder.ts / review.ts / mcp-config.ts / tool-service.ts

## 约束

- **Scope 原语**：状态归属 = Session 级（stateDir 注入，随会话生命周期）；Transport 连接 = 运行时资源（私有字段）；无 App 级隐式持有（无模块级可变 let 存"最近会话"）
- **依赖方向**：基础层不得依赖上层——门面 index.ts 只 re-export 核心（无 cli/serve 反向引用，ESM 环消除）
- **单一事实源**：types.ts 为核心类型唯一来源；快照 + Fact 日志双轨持久化（恢复读快照不重放）
- **命令纪律**：Command 不持有可折叠状态（状态在 StateStore）；PhaseGuard 恢复期禁 Effect/Command/Signal（响声不是静默）
- **本项目硬规则**：no-user-path（代码无盘符/用户主目录硬编码）、每模块 types.ts

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 模块定位 | **纯适配层**（复用 OpenHands SDK 状态机，为消费方提供统一命令面） | "openhand核心定位是agent server…用户与agent_runtime直接接一个适配层…openhand的状态端点是用户的可观测性端点" | §模块定位 |
| 判定权 | no_progress→STUCK / 审批 / escalate 解析全部上移消费方 | "适配层薄、业务层厚、判定权在消费方" | §判定边界 |
| 小脑语义 | **会话复用（角色级固定会话）**：session_id 持久身份跨 run 复用（同一 kimi 会话，历史累积 + prefix cache 命中）；任务状态每轮重置 | "反复创建 session 肯定有问题……初次使用创建但是后面就是 resume 了"（用户 2026-08-08 拍板，见 specs/computer-use/session-reuse.md） | §会话管理 |
| 工具状态归属 | 工具使用状态在**工具自身持久化文件**（Agent 级分区，模式 = goal_memory/pitfalls），不在 session | "小脑工具状态在于工具本身的持久化文件 而不是session 和大脑的agent持久化踩坑文件类似" | §工具状态 |
| 移植范围 | 核心骨架（02 已落地）+ 定位修正（本 spec 更新） | 用户拍板 | §功能范围 |

## 测试接缝（Seam）

- 主接缝 = **`src/openhands-client/openhands-client.test.ts`**（状态机矩阵 / 相位机 / Fact seq / 命令流全链路 / 审批三路 / 事件流）+ **`transport-openhands.test.ts`**（REST 端点映射 fetch mock + WS 事件解析 + 集成 run 全链路）
- 门面可用性冒烟：`createOpenHandsClient({dir}).status()` 返回快照
- 全量验收 = **`npm run verify`**

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 移植范围 | 核心+cu_/e2e_ / 全部含 screen 工具服务 / 仅核心可测骨架 | 仅核心可测骨架 | 用户拍板最小可测——serve/CLI/cu_*/e2e_* 依赖壳/外设运行时，screen 工具服务还依赖 screen-mcp 引擎（mcp_service 外设）；先立核心骨架 + 测试，后续阶段按需扩展 |
| 2 | 依赖引入 | 引入 SDK+zod / 不引入 e2e 后续 | 引入 SDK+zod | 用户拍板——为后续 e2e/http-mcp 预留（与原 mypi 根依赖一致）；本次核心骨架不 import（避免死依赖误用） |
| 3 | 门面 | 保留 cli/serve re-export / 只保留核心 | 只保留核心 | ESM 环（index↔cli、index↔serve、tools→index）违反"基础层不得依赖上层"；本次无消费者，瘦身最干净 |
| 4 | 模块定位 | 业务引擎（含判定）/ 纯适配层 | 纯适配层 | OpenHands 核心 = agent server（适配层 + 可观测性端点）；工具判定（STUCK/审批/escalate）属消费方业务（决策依据见 research/2026-08-08-0310 + 本次讨论） |
| 5 | 小脑语义 | session 级复用（session-reuse）/ call 级一次性执行器 | 会话复用 | 用户 08-08 晚拍板"角色级固定会话"（specs/computer-use/session-reuse.md）——每轮新建 = 执行者失忆 + 壳会话堆积（实测 50 个）；复用 = 保留记忆 + prefix cache 命中。08-08 凌晨 spec 登记"call 级一次性执行器"为**已作废决策**，同日 22:30 被 session-reuse.md 推翻 |
| 6 | 工具状态归属 | session / 工具自身持久化文件（Agent 级分区） | 工具自身文件 | 工具状态是 Agent 级记忆（跨 session 存活），随会话销毁会丢失；模式 = 大脑 goal_memory/pitfalls（决策树当场确认） |
| 7 | client scope | 模块级单例 / App 工厂+Session 实例 / App 工厂+call 级实例 | App 工厂 + call 级实例 | 单例 = 反模式；client 是薄壳，状态机靠 engine.state 文件恢复（含持久 session_id），用完即弃——会话复用的是 **kimi 会话身份**（engine.state 里持久），不是 client 实例（决策树当场确认） |
| 8 | 适配层↔消费方通信 | direct call / event | event（透传） | 消费方多个且未知，判定策略各异；适配层宣布事实、消费方关心才订阅（决策树当场确认） |
| 9 | 命令面形态 | 类方法 / Command 接口+注册表 | 类方法 | 消费方都是模块内部（非第三方扩展点）；命令返回 StateSnapshot（direct call 语义）；OpenHands 依据：控制命令类方法、能力扩展才注册表（决策树当场确认） |
| 10 | client 调用方式 | 每次新建 client（含重建 transport）/ **transport App 级复用 + client call 级** | transport 复用 + client call 级 | 每次新建重建连接 = 低效；transport 无状态可 App 复用，client 每次只付状态读取代价（Multi-Scope 拆分） |
| 11 | 工具错误源 | 单一 status 字段 / **显式 errorSource 标注** | errorSource 标注 | 调用层错误（transport throw）vs 返回内容错误（tool_call_terminal）必须区分，否则踩坑记录/重试策略错乱 |

## 接口定义

```typescript
// index.ts 门面
export interface CreateOpenHandsClientOptions {
  dir: string;                 // 状态/Fact 落盘目录（call 级注入：每次工具调用新建 client，状态机从 engine.state 文件恢复）
  workflowRef?: string;        // 默认 workflow 引用
  transport?: ITransport;      // 默认 InMemoryTransport
}
export function createOpenHandsClient(options: CreateOpenHandsClientOptions): OpenHandsClient;

// OpenHandsClient（commands.ts）
run() / resume() / pause() / interrupt() / confirm() / abort() / finish() / fork() / navigate() / cleanup() / status()
goalStart() / goalStop() / goalResume() / list() / result()
onEngine(handler) / onSignal(handler) → 退订函数

// 支撑类型（types.ts 单一事实源）
ExecutionStatus（8 态）/ StateSnapshot / Fact / StoredFact / EngineEvent / SignalEvent / ITransport
```

## 成功标准

- [ ] `npm run typecheck` 通过（tsc --noEmit 零错误）
- [ ] `npm run test` 通过（含 openhands-client + transport-openhands 测试全绿）
- [ ] `npm run check` 通过（no-user-path 零违规；moduleBoundaries 不误伤）
- [ ] ESM 环消除：index.ts 无 cli/serve/tool-service import（grep 可验证）
- [ ] `npm run verify` 通过

## 待办/开放问题

- 后续阶段（本次不做）：serve HTTP 通道、控制面 CLI、cu_*/e2e_* 工具面、screen 工具服务（tools/）、trace-recorder——按需走 spec→design→plan
