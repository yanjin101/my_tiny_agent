# Hook 系统 规格（v3）
> 状态：已完成（2026-08-02）；**待办：可阻断化（2026-08-04 登记，见 §待办）**
> 创建日期: 2026-08-02 08:25
> 场景: v2 只定义了 observe-only 语义与代码结构，但从未接进运行时——审计确认 `src/index.ts` 无任何 `src/hooks/` 引用，tool-trace / overseer 两个内部 hook 全是死代码。本次重新定义规格并接线，同时修复审计发现的 6 类缺陷。

## 业务场景

mypi 依赖手动维护的规范文件（AGENTS.md、skill、check CLI）来保证 vibe coding 的稳定性。但规范文件只能约束"读到的 agent"，无法约束"运行中的 agent loop"——当 agent 处于长任务循环中时，规范文件不会自动生效。

参考 vercel/eve 的 hook 机制（`agent/hooks/*.ts` + 运行时事件），mypi 需要一个**程序化的事件订阅系统**：hook 以程序形式注册到 agent 运行时的事件流上，事件发生时自动执行观察逻辑（记录、侧写、落盘）。

**v2 的教训（本次重做的直接原因）**：v2 规格定义了完整的语义、代码结构（types/events/loader/registry/bridge）和测试，但**从未接线进 `src/index.ts`**——系统是死的。规格"成功标准 3"声称"hook 通过 subscribe() 接线，有测试证明"，但测试只证明了 bridge 本身可用，没有证明它在真实运行中被调用。规格与实际交付脱节。

## 约束

1. **observe-only（只观察）**：hook 只读事件、只做副作用（写日志、写记忆、发通知），**不能**拦截事件、**不能**阻断 agent 动作、**不能**修改/注入模型上下文。
2. **程序化订阅（程序，不是文档）**：hook 必须包含真实执行程序（handler）。没有执行程序的 `.hook.md` 不是 hook，是 skill。
3. **零侵入（不碰 agent loop）**：hook 通过 `Agent.subscribe()` 订阅 `AgentEvent` 事件流，`agent.ts` 主循环**零改动**。hook 的启动/错误/超时绝不影响 agent 的返回结果。
4. **接线义务（新增）**：hook 系统必须接进 CLI 入口（`src/index.ts`），由入口加载并派发。**未接线的 hook 系统视为未完成交付**——这是 v2 失败的直接原因，写入成功标准可机检。
5. **单一事实源（新增）**：同一事件最多有一份记录落盘。禁止"同一个工具调用被写入多个不同格式的日志文件"。记录职责归属在 Design 阶段定案，spec 只立规则。
6. **项目自包含（新增）**：mypi 内部 hook 不做任何项目之外的安装（无 install.mjs）。`install.mjs` 是 kimi-code 外部 hook 的专属标记。

## 事件清单

事件源 = `src/types.ts` 的 `AgentEvent`（agent.ts 已发射、已可订阅）。hook 事件名与 AgentEvent 的 `type` 一一对应：

| 事件 | 载荷 | 语义 |
|------|------|------|
| `agent_start` | — | 会话启动 |
| `agent_end` | messages | 会话结束 |
| `turn_start` | — | 单轮开始 |
| `turn_end` | content, toolResults | 单轮结束 |
| `message_stream` | content, tokenType | 流式 token（thinking/answer/tool_result） |
| `stream_end` | — | 流式结束 |
| `tool_execution_start` | toolName, args | 工具调用前 |
| `tool_execution_end` | toolName, result, isError | 工具调用后 |
| `context_usage` | percent, tokens, maxTokens | 上下文占用 |
| `error` | message | 错误 |

**假事件全部废除**：`BeforeConclusion`、`BeforeToolUse`、`BeforeCompact`、`UserPromptSubmit`、`Stop` 等——agent.ts 从未发射它们，声明了也无法触发。kimi-code 引擎的专属事件（UserPromptSubmit/Stop）不属于 mypi hook 事件域（见"与 kimi-code 外部 hook 的边界"）。

## Hook 定义格式

每个 hook 一个目录，放在 `.agents/skills/mypi-hooks/{name}/`：

```
.agents/skills/mypi-hooks/{name}/
├── hook.md       ← 声明（元数据，供人/AI 阅读）
└── handler.mjs   ← 程序（observe-only 处理器，必需）
```

### hook.md（声明格式）

```markdown
# Hook: <名称>
> 创建日期: YYYY-MM-DD HH:MM
> 场景: <为什么需要这个 hook>

## On
<AgentEvent type> [matcher 正则]

## Observe
观察行为描述——记录什么、输出到哪里、消费哪些字段。

## SideEffect
handler.mjs 的副作用说明（写哪个文件、存哪个存储、调用哪些 API）。
```

- `## On`：一行，事件名 + 可选 matcher 正则。**MVP 范围：仅 typed 定点订阅**（绑定单个事件类型）；wildcard（`*`）不采用。
- **必须包含 `> 创建日期` 与 `> 场景` 头部**（doc-completeness 强制）。
- **禁止 `## Check` / `## Action` / `## Gate`**——v1 阻断语义残留，v3 同样禁止（审计发现 overseer/hook.md 违规，属缺陷 3）。

### handler.mjs（程序格式）

```javascript
/** @param {{id: string, ts: number, event: import("/src/types.ts").AgentEvent}} hookEvent */
export async function handle(hookEvent, ctx) {
  // observe-only：只读 hookEvent，只做副作用
}
```

- 命名导出 `handle`，动态 import 加载。
- 抛错/超时（默认 5s）只记录，**不冒泡**到 agent loop。

## 生命周期

```
入口启动（src/index.ts）
  → discover（扫 .agents/skills/mypi-hooks/*/hook.md）
  → parse + validate（loader 解析、事件名合法、handler 存在）
  → register（registry 按事件分桶）
  → agent.subscribe(hookEvent => dispatch(...))  ← 唯一接线点，入口负责调用
  → 事件到达 → 按事件 + matcher 派发 → handler 异步执行（fire-and-forget，id 承载顺序）
```

- 加载失败（缺 handler、坏文件）不影响 agent 启动：记录错误，跳过该 hook。
- 派发 fire-and-forget：handler 并发异步执行，不阻塞 emit 返回。完成顺序由 `HookEvent.id`（evt_N）承载。

## 接口定义

### 类型（src/hooks/types.ts）

```typescript
/** Hook 事件名 = AgentEvent 的 type 判别值（MVP 仅 typed 定点订阅） */
export type HookEventName = AgentEvent["type"];

/** 派发给 handler 的事件（附唯一 id 与时间戳） */
export interface HookEvent {
  id: string;          // evt_ + 递增序列，进程内唯一，幂等键
  ts: number;
  event: AgentEvent;
}

/** matcher：正则匹配事件载荷字符串字段 */
export interface Matcher {
  pattern: string;
  field?: string;      // 缺省匹配所有字符串字段
}

/** hook 声明（hook.md 解析结果） */
export interface Hook {
  name: string;
  event: HookEventName;
  matcher?: Matcher;
  observe: string;     // ## Observe
  sideEffect: string;  // ## SideEffect
  sourcePath: string;
  handlerPath: string; // 同目录 handler.mjs 的绝对路径
}

export interface HookLoadResult {
  hooks: Hook[];
  errors: { path: string; message: string }[];
  skipped: { path: string; reason: string }[];  // kimi-code 外部 hook（install.mjs）
  compatible: Hook[];                            // 双端兼容 hook（On 节兼容事件，compat 层驱动）
}
```

### 错误码

```
ERR_HOOK_PARSE / ERR_HOOK_FILE_NOT_FOUND / ERR_HOOK_INVALID_FORMAT /
ERR_HOOK_UNKNOWN_EVENT / ERR_HOOK_HANDLER_MISSING / ERR_HOOK_HANDLER_LOAD
```

### Loader / Registry / Bridge API

- `parseHookFile(filePath): Hook` — 解析 hook.md
- `loadHooks(dir): HookLoadResult` — 扫描 `.agents/skills/mypi-hooks/*/hook.md`（含 install.mjs → skipped）
- `HookRegistry` — `register(hook)` / `findByEvent(event)` / `findSubscribers(event, agentEvent)` / `clear()`
- `createHookBridge(agent, registry)` — 调 `agent.subscribe`，按事件+matcher 派发 handler；返回 unsubscribe 函数
- **入口接线**：`src/index.ts` 在创建 agent 后调用 `loadHooks` + `register` + `createHookBridge`（与 TUI/session 订阅并行，互不影响）

## 与 kimi-code 外部 hook 的边界（v3：双端兼容）

**v3 决策（已定）：mypi 兼容 kimi-code 外部 hook**——同一个 hook 定义在 mypi 与 kimi-code 两端都能被驱动。`compliance-self-check` 不搬走、不删除，保留在 mypi-hooks 目录，作为"双端兼容 hook"的首例。

**机制**：hook 声明（hook.md）不变；handler 程序写成**双模式**——被 mypi 动态 import 时导出 `handle`，被 kimi-code 按 `command` 拉起时走 stdin JSON + stdout 契约。mypi 运行时提供 **kimi-code 事件映射层**，把 kimi-code 专属事件映射到 mypi 的触发时刻：

| kimi-code 事件 | mypi 触发点 | 说明 |
|---------------|------------|------|
| `UserPromptSubmit` | 用户输入提交时（agent.run 前） | 回环前提示 |
| `Stop` | agent_end（一轮 run 结束） | 结束时检查/阻断 |

- **观察型（UserPromptSubmit 类）**：mypi 端走 observe-only 语义，只提示不阻断。
- **阻断型（Stop 类）**：kimi-code 端保留 exit 2 阻断能力（引擎特性）；mypi 端无阻断语义（observe-only 硬约束），映射为"记录检查结果到审计日志"，由上层（人/check CLI）决定是否处置。

**约束 4（接线义务）与约束 6（项目自包含）的关系**：mypi 内部 hook 无 install.mjs；`compliance-self-check` 因需要注册到 kimi-code config.toml **允许**保留 install.mjs（它做的是"注册到 kimi-code"的安装，属于该 hook 的双端兼容职责），但 loader 对其 `skipped` 的判别规则不变——它在 mypi 端由"兼容层"加载，不走普通内部 hook 路径（或按设计定案）。

## 核心决策

| 决策点 | 选择 | 理由 | 替代方案 |
|--------|------|------|----------|
| hook 系统是否接线 | **接线**（v3 必做） | v2 死代码的直接教训；未接线=未完成 | 不接线（否决：等于没做） |
| 接线点 | `src/index.ts` 的 agent.subscribe 处 | 与 TUI/session 订阅并行，agent.ts 零改动（约束 3） | agent.ts 内部（否决：侵入主循环） |
| 事件记录单一事实源 | 一个事件最多一份落盘 | 审计发现 tool-calls.jsonl / wire.jsonl / sqlite / span 四处重叠 | 各写各的（否决：腐化） |
| tool-trace 是否保留 | **不保留独立 hook**（已定案，依据 `research/2026-08-02-0838-eve-observability.md`）：工具链路 = `agent.action{kind:tool}` span，由 trace hook 记录、CLI 消费 | eve 模式证明"hook 记录 + CLI 消费"解耦；tool-calls.jsonl 与 trace 记录职责重叠 | 保留独立 hook（否决：第三份冗余） |
| trace 模块是否保留 | **去耦合改造**（已定案）：删除 agent.ts/llm.ts 内嵌 span 逻辑，改为 trace hook（订阅 AgentEvent 生成 span）+ CLI 消费命令；`src/trace/` 代码降级为 trace hook 内部实现或删除 | eve 证明可观测性与 agent loop 完全解耦；mypi 当前把 span 逻辑耦合进 React Loop 是过度设计 | 维持内嵌（否决：耦合） |
| traceId 语义 | **session = trace**：traceId 用跨会话稳定 id（session 级），解决当前每次 run 随机 8 位问题 | eve 的 agent.* 结构语义；trace 可跨会话关联 | 维持每次随机（否决：不可关联） |
| trace 消费端 | **CLI 命令**（如 `mypi trace ls` / `show`，遵循 CLI Harness 标准，成对交付） | eve `eve traces` 模式；解决 mypi"只写不读" | 无消费端（否决：半成品重演） |
| compliance-self-check 去留 | **双端兼容**（已定案）：mypi 提供 kimi-code 事件映射层，一个 hook 两端驱动 | 自监督价值在 mypi 同样需要；避免两份维护 | 移出 mypi-hooks / 删除（否决） |
| 双端兼容的 handler 形态 | **双模式单文件**：同一 handler 被 import 导出 handle、被 CLI 拉起走 stdin/stdout | 单一事实源（一份代码两端用） | 两个程序文件（否决：副本分裂重演） |

## 成功标准

1. **接线可机检**：`src/index.ts` 存在对 `createHookBridge`（或等价入口接线函数）的调用；功能测试证明事件触发时 handler 真实执行（写测试文件断言副作用落盘）。
2. `src/hooks/` 代码语义为 observe-only：无 GateKind、无 blockDecision、无 Check/阻断 API。
3. 事件记录收敛：同一事件不再存在多份不同格式的日志落盘（grep 可验证 `.mypi/traces/tool-calls.jsonl` 的写入者唯一；`agent.ts`/`llm.ts` 无 `startSpan`/`withSpan` 残留）。
4. 所有 hook.md 合规：含 创建日期 + 场景，无 `## Check/Action/Gate`（`npm run check` 强制）。
5. `check.mjs` 副本分裂解决：源码单份（单一事实源）。
6. **双端兼容可机检**：`compliance-self-check` 的 handler 在 mypi 端能被映射层驱动（功能测试：模拟用户提交输入 → handler 被调用）；kimi-code 端保持原 CLI 契约（stdin/stdout）。
7. **trace 闭环可机检**：trace hook 订阅 AgentEvent 生成 span 落盘（功能测试断言 span 文件存在）；CLI 消费命令能列出/查看 trace（`--json` 输出，CLI Harness 合规）。
8. `npm run check` 14 项全绿，`npm test` 覆盖 loader/registry/bridge + 入口接线 + 双端兼容 + trace hook。

---

## 待办：hook 可阻断化（对齐生态，2026-08-04 登记）

> **状态：未实施（仅登记）**。本节是未来演进方向，不是当前规格的一部分；实施前需先走 spec → design → plan 流程并重新评估 v3 约束 1/3（observe-only、零侵入）。

### 背景与动机

- **生态事实**：kimi code / Claude Code 的 hook 事件集（`PreToolUse` / `PostToolUse` / `Stop` 等）是**可阻断**的——handler 返回 `action: 'allow' | 'block'`，PreToolUse 可拦截工具调用、Stop 可拒绝 agent 停止（kimi 源码取证：`packages/agent-core/src/session/hooks/types.ts` 的 `HookResult.action`）。OpenHands 同款（PreToolUse 阻断 + `blocked_actions` 持久化 + Stop hook 拒绝停止）。
- **mypi 现状**：v3 约束 1 硬约束 observe-only——hook 只能看不能管。双端兼容（§与 kimi-code 外部 hook 的边界）把 kimi 的阻断事件（Stop）映射为 mypi 端的"记录检查结果"，由上层处置。
- **动机**：① 兼容生态——同一个 hook 声明两端驱动时，阻断语义两端不一致（kimi 端能拦、mypi 端只能记）；② computer-use 的 harness 需要可阻断 hook（PreToolUse 工具闸门、Stop 停止闸门），若 mypi 作为宿主也具备阻断能力，harness 可在 mypi 内复用（不必依赖 kimi -p 子进程）。

### 待办内容（实施时的方向，非承诺）

1. **事件集扩展**：从 AgentEvent 派生阻断点——`tool_execution_start` 之前加 `PreToolUse` 阻断检查点、`agent_end` 之前加 `Stop` 阻断检查点（对齐 kimi 事件名，生态兼容）。
2. **阻断语义**：handler 增加返回值契约 `{ action: 'allow' | 'block', reason }`；bridge 收集 block 决策 → agent loop 执行拦截。**默认 observe-only**（不声明阻断能力的事件维持现状），显式声明可阻断的事件才生效——与生态对齐（kimi 仅 PreToolUse/Stop 等可阻断）。
3. **约束冲突处理**：v3 约束 3「零侵入（agent.ts 主循环零改动）」需重新评估——阻断检查点必须进主循环（在工具执行前/agent 结束前插入）。这是 v3 与可阻断化不可调和的冲突，实施时以新 design 为准。
4. **双端兼容升级**：`compliance-self-check` 的 Stop 阻断语义在 mypi 端从"记录"升级为"真实阻断"（如果走 kimi 语义）。
5. **关联依据**：
   - kimi code 源码：`packages/agent-core/src/plugin/manifest.ts`（插件 hooks 字段）、`src/session/hooks/types.ts`（16 种事件 + allow/block）
   - OpenHands：`research/2026-08-03-0154-openhands-agent-sdk.md` §7（hook 事件集与 mypi 逐字一致、阻断原因持久化）+ `software-agent-sdk` 的 `ConversationState.blocked_actions/blocked_messages`
   - OpenCodeReview 无 hook（CLI 形态），不参考
   - computer-use harness（`designs/computer-use/openhands-shell.md` §7）：PreToolUse 工具闸门 / Stop 停止闸门是 harness 的硬约束层——mypi 可阻断化后 harness 可在 mypi 内实现
