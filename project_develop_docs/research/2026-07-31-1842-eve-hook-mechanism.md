# vercel/eve Hook 机制研究报告（v2 — 含流程图）
> 场景: 研究 eve 框架的 hook 机制（订阅→分发→接收），为 mypi-hook 系统（v2 observe-only）提供参考

> 来源: 源码分析（~/agent/eve，packages/eve/src）+ 官方文档（docs/guides/hooks.md）
> 调研日期: 2026-07-31
> 核心发现: eve 的 hook 是程序化 observe-only 事件订阅者——编译期扫描 agent/hooks/*.ts → 运行期按事件分桶 → 事件先持久化再派发 hook；mypi-hook v2 已对齐其核心语义（observe-only/事件 id/wildcard 决策）
> 与 mypi 的相关性: 直接借鉴——HookEvent.id（幂等键）、wildcard 通配订阅（MVP 不采用，后置）、subagent 事件族（待定）；错误语义（eve 传播为 turn.failed）刻意不照搬，mypi 保守吞错保 loop

> 分析日期：2026-07-31
> 用途：研究与学习，借鉴其事件订阅设计（不引入依赖）
> 源码根目录：`~/agent/eve`（packages/eve/src）
> 更新：v2 补充完整调用链证据与流程图（explore 子 agent 深挖）

## 1. 结论速览

eve 的 hook = **程序化 observe-only 事件订阅者**。hook 以 TS 程序注册到运行时事件流，事件触发时执行副作用（审计、指标、告警、落库）。与 mypi v2 的核心语义一致：**不拦截、不阻断、不注入模型上下文**。

三层结构：
- **订阅**（编译期 + 运行期 resolve）：`agent/hooks/*.ts` 被扫描 → 编译 → 校验 → 按事件分桶注册
- **分发**（turn 内每个流事件）：`handleEvent` 五段式——adapter → stamp → durable write → hooks → dynamic resolvers
- **接收**：hook handler 收 `(event, ctx)`，typed 先、wildcard 后，错误上抛为 `turn.failed`

## 1.1 术语：typed 与 wildcard 的中文语义

> **mypi 决策**：MVP 仅采用 typed 定点订阅；wildcard 不采用（见报告末尾"对 mypi 的借鉴"）。本节省为通识说明（eve 的两种订阅粒度）。

hook 的订阅粒度分两种，eve 与 mypi 语义一致：

| 术语 | 中文语义 | 订阅方式 | 类比 | 触发条件 |
|------|---------|---------|------|---------|
| **typed hook**（类型化订阅 / 定点订阅） | hook 明确绑定**某一个具体事件类型**，只在该类型的事件到达时触发 | `events: { "tool_execution_end": handler }`（hook.md 的 `## On` 写具体事件名） | **订一份特定报纸**——只有那份报纸到了才读 | 事件类型 == 绑定的类型 |
| **wildcard hook**（通配订阅 / 全量订阅） | hook 声明订阅**全部事件**，任何类型的事件到达都触发 | `events: { "*": handler }`（hook.md 的 `## On` 写 `*`） | **订了报纸全站**——每一期都读 | 任何事件都触发 |

**为什么叫 typed**：TS 语境下 "typed" 指"有明确类型"——typed hook 的事件签名是**静态已知的具体类型**（如 `action.result` 事件能拿到类型化的工具结果），编译器/类型系统可以检查。wildcard 的 `*` 则放弃了类型静态性（任何事件都来），换取"全量覆盖"。

**两者怎么共存（派发顺序）**：一条事件到达时，**先跑绑定该具体类型的 typed hook，再跑 wildcard hook**（顺序稳定）。wildcard 不参与 typed 分桶——它单独一个桶，事件到达时同时查两个桶：typed 桶（精确匹配）+ wildcard 桶（全收）。

**为什么 typed 先、wildcard 后**（eve 只陈述顺序未给理由，以下为推断的工程依据）：
1. **specific-first 是通用约定**——路由表（精确路径 > 通配符）、异常处理（具体 catch > 通用 catch）同源；精确订阅者优先看到未被通配逻辑碰过的事件，对该事件的"解读权"优先
2. **可预期性**——多个 hook 写同一审计流时，固定顺序保证落盘行序稳定（同一事件的记录，typed 在前）
3. **防御兜底污染**——typed 先跑，即使 wildcard 违反规范写了共享状态，也不影响精确处理者
4. **聚合后置的直觉**——wildcard 典型用途是全量镜像/聚合，让特定处理先完成、镜像最后落盘

**这是一条稳定性契约，不是性能或依赖需求**：observe-only 语义下顺序不影响正确性，只影响可预期性——**不可随手换序**。

**什么时候用哪个**：
- 审计/记录某个特定动作（如"只记录工具调用"）→ **typed**，精确、类型安全
- 全量审计/镜像所有事件（"不管发生什么都落一份"）→ **wildcard**，一个 hook 覆盖所有，新事件类型自动包含

---

## 2. 总架构（编译期 → 运行期）

```mermaid
flowchart TB
    subgraph 编译期
        A[discover-agent.ts:210<br/>扫描 agent/hooks/*.ts] --> B[named-source-directory.ts<br/>递归 walker 字母序]
        B --> C[HookSourceRef<br/>module ref]
        C --> D[normalize-hook.ts:14<br/>compileHookEntry 派生 slug]
        D --> E[CompiledAgentNodeManifest.hooks]
    end
    subgraph 运行期 resolve
        E --> F[resolve-agent.ts:88<br/>Promise.all 逐个 resolveHookDefinition]
        F --> G[resolve-hook.ts:19<br/>import 模块 + 校验 events.* 是函数]
        G --> H[registry.ts:49<br/>createRuntimeHookRegistry 按事件分桶]
        H --> I[resolve-agent-graph.ts:241<br/>hookRegistry 挂到 agent node]
    end
    I --> J[(RuntimeBundle<br/>turn 内生效)]
```

关键：**compile 只编元数据（slug），handler 合法性校验延迟到 resolve**——类型错误在启动时暴露，不静默。

---

## 3. 事件处理管线（handleEvent 五段式）

每个流事件到达时，`workflow-steps.ts:307 handleEvent` 按**严格顺序**处理：

```mermaid
sequenceDiagram
    participant A as channel adapter<br/>adapter.ts:233
    participant B as stamp<br/>message.ts:1432
    participant C as durable stream<br/>workflow-steps.ts:304
    participant D as hooks<br/>hook-lifecycle.ts:16
    participant E as dynamic resolvers<br/>workflow-steps.ts:316+

    Note over A,E: handleEvent 五段式（workflow-steps.ts:307）
    A->>B: adapter handler 先跑（错误吞掉，log.error）
    B->>C: 打 meta 戳 {at, id: evt_+ULID}
    C->>C: NDJSON 写入 Workflow run stream（持久化）
    C->>D: dispatchStreamEventHooks：typed 先 → wildcard 后
    D->>E: dynamic model → dynamic tool → skill → instruction
    Note over D,E: hook 抛错不吞 → 向上穿透 → turn.failed 级联
```

**核心保证**：事件**先持久化，再跑 hook**——hook 抛错不影响 stream 一致性，重试重放有稳定依据。

---

## 4. 订阅 → 分发 → 接收（三阶段详解）

### 阶段 A：订阅（hook 如何注册）

```mermaid
flowchart LR
    subgraph hook 文件
        H1["agent/hooks/audit.ts<br/>defineHook({events})"]
        H2["agent/hooks/auth/guard.ts<br/>slug: auth/guard"]
    end
    H1 --> R1[registry streamEventsByType<br/>按事件类型分桶 Map]
    H2 --> R1
    H2 --> R2[streamEventsWildcard<br/>* 进 wildcard 桶]
    R1 --> D[dispatchStreamEventHooks<br/>typed 先 → wildcard 后]
```

- slug = 路径 basename 去扩展名去 `hooks/` 前缀（`hooks/auth/guard.ts` → `"auth/guard"`）
- 注册表双桶结构：`streamEventsByType: Map<eventType, entries>` + `streamEventsWildcard: []`，派发只遍历两个桶，O(1)
- **subagent 隔离**：子代理可带自己的 `agent/hooks/`，只在自身 scope 生效

### 阶段 B：分发（事件从哪发射）

一个 turn 的**事件发射链**（从 driver 到具体 emit）：

```
workflow-entry.ts:130 runDriverLoop
 → turn-dispatch.ts:24 dispatchAndAwaitTurn
 → workflow-steps.ts:585 dispatchTurnStep
 → turn-workflow.ts:56 turnWorkflow → :112 turnStep
 → workflow-steps.ts:138 turnStep
 → node-step.ts:75 createToolLoopHarness
 → tool-loop.ts（内部调 emission.ts 各 emit*）
 → 每个 emit → workflow-steps.ts:299 emit → :307 handleEvent
```

### 阶段 C：接收（hook handler 看到什么）

```typescript
// hook-lifecycle.ts:38-56 buildHookContext
interface HookContext {
  agent:   { name, nodeId? };          // 来自 BundleKey
  channel: { kind?, continuationToken? }; // 来自 ChannelKey + ContinuationTokenKey
  session: { id, auth, turn, parent };   // 来自 buildCallbackContext（ALS）
  // 完整事件：event.meta.id / event.meta.at / event.data
}
```

---

## 5. 事件时间线（一个完整 turn）

```mermaid
sequenceDiagram
    participant TL as tool-loop<br/>harness
    participant EM as emission.ts
    participant HS as step-hooks.ts
    participant EV as handleEvent<br/>workflow-steps.ts
    participant HK as hooks

    TL->>EM: 首个 step preamble<br/>emitTurnPreamble
    EM->>EV: session.started（仅一次）<br/>turn.started<br/>message.received
    EV->>HK: 派发 hooks
    TL->>HS: prepareStep
    HS->>EV: step.started
    EV->>HK: 派发 hooks
    TL->>HS: 工具调用<br/>emitStepActions
    HS->>EV: actions.requested<br/>action.result<br/>step.completed
    EV->>HK: 派发 hooks
    TL->>EM: turn 结束<br/>emitTurnEpilogue
    EM->>EV: turn.completed<br/>session.waiting / session.completed
    EV->>HK: 派发 hooks
```

---

## 6. 错误传播路径（hook 抛错 → turn.failed）

```mermaid
flowchart TB
    H[hook handler 抛错<br/>hook-lifecycle.ts:29 不 catch] --> R[handleEvent reject<br/>workflow-steps.ts:307]
    R --> C[classifyModelCallError<br/>tool-loop.ts:1199]
    C -->|可恢复| RC[emitRecoverableFailedTurn<br/>emission.ts:243]
    C -->|终局| TC[emitStepAndTurnFailed<br/>emission.ts:199]
    RC --> W1[session.waiting<br/>等待恢复]
    TC --> F1[step.failed → turn.failed]
    F1 --> F2[+ session.failed<br/>emission.ts:230]
    W1 --> W2[后续可重试]
```

**与 mypi 的差异**：eve 认为 hook 失败是**真实失败**（级联为 turn.failed）；mypi v2 选择"吞掉只 log"（用户要求绝不碰 agent loop）。failure 事件本身也走 emit，hook 能订阅到 `turn.failed`/`session.failed`。

---

## 7. 事件时间线与持久化细节

| 项 | 证据 |
|----|------|
| meta 戳 | `protocol/message.ts:1432` stampMessageStreamEvent：`meta = {at: ISO, id: "evt_"+ULID}` |
| 序列化 | `protocol/message.ts:1445` encodeMessageStreamEvent：**NDJSON**（`JSON.stringify + \n`） |
| 写入目标 | workflow-steps.ts:304 → Workflow SDK run stream（`workflow-core-shim.ts:51`）——durable，跨 step 持久 |
| 读回放 | `workflow-runtime.ts:172` Runtime.getEvents() → `parseNdjsonStream` 按行 JSON.parse |
| hook 与 adapter 关系 | 同源结构（事件→副作用 handler 映射），adapter 收 `event.data` + 可变 ctx、错误吞；hook 收完整 event + 只读 ctx、错误上抛 |

---

## 8. 与 mypi v2 对照

| 维度 | eve | mypi v2 | 差距 |
|------|-----|---------|------|
| 定义 | TS 程序 `defineHook` | hook.md 声明 + handler.mjs 程序 | 等价 |
| 事件 | 27+ 种 stream event（含 subagent.*） | 10 种 AgentEvent | mypi 更少但够用 |
| 事件唯一 id | `meta.id`（evt_+ULID，随事件持久化） | `HookEvent.id`（evt_N 递增，派发时生成） | 等价语义；eve 更早（stamp 时） |
| wildcard | 支持 `*`（独立桶，typed 先） | ✖ **MVP 不采用**（`*` 报 `ERR_HOOK_UNKNOWN_EVENT`）；registry 预留加桶位置，外部接口 `findSubscribers` 不变 | 用户决策：typed 足够解决大部分问题，wildcard 后置 |
| 事件先持久化 | durable stream（Workflow run） | 无统一持久化（hook 自写） | mypi 轻量 |
| 错误处理 | 传播 → turn.failed | 吞掉只 log | 不同哲学（mypi 保守） |
| 执行模型 | await 顺序调用 | 并发 + id 标签（消费者排序） | 设计选择 |
| 隔离 | subagent 独立 hooks | 无概念 | 未实现 |

---

## 9. 对 mypi 的借鉴（已完成/待定）

已完成：
1. ✅ `HookEvent.id`（幂等键）
2. ✅ 单查询分发（findSubscribers）+ 桶结构私有化
3. ✅ 订阅模型回归 MVP：仅 typed 定点订阅（wildcard 不采用，`*` 报 `ERR_HOOK_UNKNOWN_EVENT`）

待定：
4. **wildcard 全量订阅**：用户决策后置——typed 已覆盖大部分场景；需要全量审计/镜像时在 registry 加独立桶，外部接口 `findSubscribers` 不变
5. **subagent 事件**：eve 有 `subagent.*` 事件族（called/started/event/completed）+ 子代理独立 hooks——mypi 的 subagent-runtime 未来可对齐
6. **事件持久化统一**：eve 靠 Workflow run stream，mypi 无此基建；若未来需要事件回放，可让 bridge 统一落 NDJSON（所有事件一份流，hook 订阅它）
