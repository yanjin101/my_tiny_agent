# eve 可观测性架构研究报告

> 创建日期: 2026-08-02 08:38
> 场景: 评估 mypi 的 trace 模块是否"过度设计"——用户质疑将 span 逻辑内嵌进 agent.ts/llm.ts 的耦合方式，倾向"hook 记录 trace + CLI 消费 trace"的解耦模式。深入 eve 源码取证，验证该方向的合理性。

## 来源

- eve 仓库（本地取证）：`D:/learn/agent/eve`
- 关键文件：
  - `research/provider-neutral-local-observability.md`（设计文档，status: proposed，2026-07-24）
  - `packages/eve/src/harness/local-instrumentation-runtime.ts`（本地插桩运行时）
  - `packages/eve/src/harness/agent-otel-provider.ts`（OTel provider，553 行）
  - `packages/eve/src/harness/agent-trace-context-store.ts`（trace 状态存储，194 行）
  - `packages/eve/src/harness/local-trace-span-processor.ts`（本地 span 落盘）
  - `packages/eve/src/harness/local-trace-retention.ts`（trace 保留策略，343 行）
  - `packages/eve/src/cli/commands/trace.ts`（CLI 消费端，444 行）
  - `packages/eve/src/execution/subagent-usage-span.ts`（subagent 用量 span）
- GitHub: https://github.com/vercel/eve

## 核心发现（一句话）

**eve 不做"内嵌 trace 模块"：可观测性是两层解耦结构——生命周期事件（hook）负责记录、provider 负责生成 span、CLI 命令负责消费**；agent loop 本身零可观测性逻辑。

## eve 的可观测性架构

### 1. 分层结构（三层解耦）

```
AI SDK 回调 ──> bridge（适配器，翻译成 eve 生命周期事件）
                    │
                    ▼
            lifecycle hooks（before/after 事件，provider 无关）
                    │
        ┌───────────┼──────────────┐
        ▼           ▼              ▼
   local OTel    Vercel        Braintrust
   provider      provider      provider
   （本地 trace） （云端）      （第三方）
                    │
                    ▼
              .eve/traces/v1/<traceId>/<spanId>.otlp.json   ← 不可变 OTLP/JSON 段
                    │
                    ▼
          eve traces ls / eve traces [trace]   ← CLI 消费命令
```

### 2. 关键机制

**① Lifecycle hooks（生命周期事件）是唯一记录入口**
```ts
interface LifecycleHooks {
  before(name: "model.call", event: ModelCallStartedEvent): Promise<void>;
  after(name: "model.call", event: ModelCallTerminalEvent): Promise<void>;
  before(name: "tool.call", event: ToolCallStartedEvent): Promise<void>;
  after(name: "tool.call", event: ToolCallTerminalEvent): Promise<void>;
}
```
- 事件是 **eve 自有的不可变类型**（eve-owned identities and payloads），AI SDK 的 `callId` 只是桥接细节，不是 provider 的身份
- **bridge 不创建 span、不导出记录**——它只翻译事件；span 是 provider 的事

**② Provider = 普通 hook 定义（hook 模式生成 span）**
- "Providers are ordinary lifecycle hook definitions. Each provider subscribes by defining handlers only for the eve-owned events it cares about"
- OTel provider：`before` 返回 span，`after` 关闭 span
- **每个 provider 拥有独立的 trace 图**（不共享、不继承环境上下文）
- 多个 provider 可观察同一次 attempt，但 **执行恰好发生一次**（bridge 保证）

**③ agent.* 结构语义（trace 的骨架约定）**
```
session trace                              {agent.session.id}   ← 会话就是 trace
  +-- agent.turn                           {agent.turn.id, sequence}
      +-- agent.step                       {agent.step.index, attempt}
          +-- model-provider spans
          +-- agent.action                 {kind: tool/skill/subagent/remote-agent}
              +-- tool-provider spans
```
- **session = trace**（不是长生命周期 span），所有 turn 共享同一 traceId
- subagent 用自己的 session trace，通过 link 指回调用方 action
- 结构化属性（`agent.*`）便宜且默认开启；**消息内容、模型输出、工具参数/结果默认不捕获**（可选，off by default）

**④ 本地存储：不可变 OTLP/JSON 段是唯一事实源**
- `eve dev` 注册私有 local OTel provider，零配置
- 落盘：`.eve/traces/v1/<traceId>/<spanId>.otlp.json`（32 hex traceId / 16 hex spanId）
- "Immutable OTLP/JSON segments are the canonical local store. **A future DuckDB or dashboard index is a rebuildable consumer of that spool, not a second source of trace identity**"——索引是可重建的消费者，不是第二个事实源

**⑤ CLI 消费端（`eve traces`）**
- `eve traces ls`：列出本地 trace（新→旧），支持 `--json`（agentName/durationMs/sessionId/spanCount/traceId）
- `eve traces [trace]`：traceId（32 hex）或 sessionId 精确匹配、前缀匹配、歧义时报错
- 消费者是**独立命令**，读 `.eve/traces/v1/` 目录，与生成端零耦合

**⑥ 保留策略（retention）**
- `local-trace-retention.ts`：maxAgeMs / maxTotalBytes / retainCount 三参数控制
- 启动时清扫（prune）超限 trace；`EVE_TRACES=off` 可关掉写入（但保留上下文传播）

### 3. 交付节奏（设计文档明示的分阶段）

1. Lifecycle bridge（未使用的原语，不发射 trace）
2. Per-attempt wiring（harness 传入 bridge）
3. Local OTel provider（内存证明 trace 树）
4. Persistence（OTLP/JSON 落盘）
5. **Inspection（`eve traces ls` / `eve traces [trace]` CLI）**
6. Public providers（推广到 OTel/Vercel/Braintrust/custom）

→ **记录端和消费端是分阶段交付的，但消费端（CLI）在设计中是一等公民**，不是事后补的。

## 与 mypi 现状的对比

| 维度 | mypi 现状（src/trace/） | eve 做法 |
|------|------------------------|----------|
| 记录方式 | **内嵌 agent.ts/llm.ts**：`startSpan`/`withSpan` 散落在主循环里 | **lifecycle hook 事件**：bridge 翻译 AI SDK 回调 → 事件 → provider 订阅生成 span |
| 事件来源 | 手动调 `tracer.startSpan("turn"/"llm.call"/"tool.exec")` | 统一的 `before/after` 生命周期事件（session/turn/step/model/tool） |
| 格式 | 自造 JSON（每 span 一文件） | 标准 OTel（OTLP/JSON） |
| 消费端 | **无**（`readTrace` 零调用方） | `eve traces ls` / `eve traces [trace]` CLI |
| 事实源 | `.mypi/traces/` 目录 + tool-calls.jsonl（hook 写）两处，语义重叠 | 不可变 OTLP/JSON 段唯一；索引是重建型消费者 |
| traceId | 每次 run 随机 8 位，不可跨会话 | session = trace（sessionId 稳定），traceId 32 hex |
| 内容捕获 | tool span 带 resultPreview | 消息内容/工具结果默认 off（可选） |

## 结论：用户方向的正确性

**1. "trace 逻辑耦合进项目是不是过度设计"——是，eve 证明可观测性可以完全解耦**

- mypi 的 agent.ts 是 React Loop 核心，却掺着 `tracer.startSpan("turn")`、`tracer.withSpan("llm.call")`、`toolSpan.end({resultPreview})`——这些**属于可观测性关注点，不属于 agent loop 逻辑**
- eve 的 agent loop 只发生命周期事件（通过 bridge/harness），**span 生成、属性命名、落盘格式全部是 provider 的事**。mypi 的 AgentEvent 发射（`emit({type:"turn_start"})` 等）已经是 eve 式的事件源，**span 逻辑可以从 agent.ts 里剥出去**

**2. "hook 记录 trace + hook 提供 CLI 消费 trace"——正是 eve 模式，方向正确**

- 记录：写一个 `trace` hook 订阅 AgentEvent（turn_start/turn_end/tool_execution_start/tool_execution_end）→ 生成 span → 落盘。**注意**：hook 系统 v3 的三条语义（observe-only）天然适配——trace 记录就是 observe-only 的典型用例
- 消费：CLI 命令（如 `mypi trace ls` / `mypi trace show <id>`）读 trace 目录。这正是 eve `eve traces` 的模式
- eve 的交付顺序（先记录、后消费、消费端一等公民）值得 mypi 参考：**trace hook + CLI 消费应成对交付**

**3. tool-trace 的定位（用户 roadmap）**

- 用户设想"tool-trace 可以消费 trace 模块产出的内容"——在 eve 模式里，**消费端就是 CLI**（`eve traces`），tool-trace 不需要单独存在
- 工具调用链路 = `agent.action{kind:tool}` span，由 trace hook 记录；tool-trace hook 与 trace 记录职责重叠，**应并入 trace hook（记录端）或由 CLI（消费端）覆盖**

**4. 不照搬的部分（mypi 取舍）**

| eve 用 | mypi 是否照搬 | 理由 |
|--------|--------------|------|
| 完整 OpenTelemetry（`@opentelemetry/api` + `@vercel/otel`） | **不照搬** | 重依赖；mypi MVP 只需 JSON 落盘 + CLI 读；OTel 是为多 provider/云端准备的 |
| 多 provider（OTel/Vercel/Braintrust） | **不照搬** | mypi 只有一个本地消费者 |
| provider 独立 trace 图 | **简化** | mypi 一个记录者，一个 trace 图 |
| 生命周期 bridge（适配 AI SDK 回调） | **不需要** | mypi 直接 emit AgentEvent，事件源就是自己 |
| session = trace + 稳定 traceId | **照搬** | 可跨会话关联（解决 mypi traceId 随机 8 位问题） |
| CLI 消费（`eve traces ls`） | **照搬** | 解决 mypi"只写不读" |
| 内容默认不捕获 | **照搬** | 减少落盘体积 |

## 对 mypi 的建议（重构方向）

**trace 模块去耦合（从"内嵌"改为"hook + CLI"）：**

1. **记录端**：删除 agent.ts/llm.ts 中所有 `tracer.startSpan/withSpan` 调用；AgentEvent 发射保持现状（已经是事件源）；新建 `trace` hook（订阅 `turn_start/turn_end/tool_execution_start/tool_execution_end`）生成 span 并落盘 `.mypi/traces/`
2. **结构语义**：session = trace（用 session 的 agentId 或 run 级 id 作 traceId，跨会话稳定）；span 层级 `turn → tool`（llm 调用可后续补）
3. **消费端**：CLI 命令 `mypi trace ls` + `mypi trace show <id>`（遵循 CLI Harness 标准：`--json` 输出）
4. **删除**：`tool-calls.jsonl`（tool-trace hook）并入 trace 记录；`src/trace/` 的 collector/tracer 代码或删除、或降级为 trace hook 的内部实现
5. **保留策略**：参考 eve 的 maxAge/maxBytes/prune（可放后续）

**与 hook 系统 v3 的关系**：trace 记录 hook 是 hook 系统接线后的**首个真实消费者**——它同时验证"接线可机检"（成功标准 1）和"observe-only 语义"，一石二鸟。

## 决策依据（对应 spec 核心决策）

- "tool-trace 是否保留" → **不保留独立 hook**，其记录职责并入 trace hook（记录端），消费由 CLI 承担（消费端）
- "trace 模块是否保留" → **去耦合改造**：从 agent.ts 内嵌改为 hook 驱动 + CLI 消费，`src/trace/` 代码相应调整
- "traceId 跨会话" → session = trace，顺带解决
