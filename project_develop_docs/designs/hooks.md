# Hook 系统 v3 设计（接线 + 可观测性解耦 + 双端兼容）

> 创建日期: 2026-08-02 08:50
> 场景: v2 只定义了 observe-only 语义与代码结构，从未接线进 `src/index.ts`（死代码）。本设计在保留 v2 语义（observe-only / 程序化订阅 / 零侵入）的基础上：① 接线进运行时；② 依据 eve 可观测性研究（`research/2026-08-02-0838-eve-observability.md`）把 trace 从 agent loop 内嵌改为"hook 记录 + CLI 消费"；③ 实现 compliance-self-check 双端兼容；④ 修复审计缺陷。
> 依据: `specs/modules/hooks.md`（v3）、`research/2026-08-02-0838-eve-observability.md`、`designs/trace.md`（旧，被本设计取代其中的"注入点"决策）

## 1. 背景与目标

| 缺陷 | 目标 |
|------|---------|
| hook 系统未接线（死代码） | `src/index.ts` 接线（loadHooks + register + bridge） |
| 记录重叠（tool-calls.jsonl / wire / sqlite / span） | 收敛：记忆层（wire+sqlite）与可观测层（span）各一份，删除 tool-calls.jsonl |
| trace 耦合进 agent.ts/llm.ts | 删除内嵌 span；trace hook 记录 + CLI 消费 |
| overseer/hook.md 违反 v2 格式 | 修复（日期/场景 + 无 Check/Action/Gate） |
| check.mjs 副本分裂 | 完整版合并回源目录，删 `.kimi-code/hooks/` 副本 |
| traceId 每次随机 | session = trace（跨会话稳定） |
| trace 只写不读 | `trace` CLI（ls / show） |

## 2. 目标架构

```
                    ┌──────────────────────────────────────────┐
                    │  src/index.ts（唯一接线点）                │
                    │  loadHooks → register → createHookBridge  │
                    └───────────────┬──────────────────────────┘
                                    │ agent.subscribe（与 TUI/session 订阅并行）
                                    ▼
                          src/hooks/（v2 代码保留，补 compat.ts）
                                    │ 按事件 + matcher 派发
                    ┌───────────────┼────────────────┐
                    ▼               ▼                ▼
            overseer hook      trace hook      compliance hook
            （计数/漂移）       （span 落盘）    （双端兼容，经 compat.ts）
                    │               │                │
                    ▼               ▼                ▼
         .mypi/overseer/    .mypi/traces/     用户提交输入时提示
         .mypi/traces/      <traceId>/<spanId>.json
                                                    ▲
                                    built-in-cli/trace/（CLI 消费）
                                    trace ls / trace show <id> / help --json
```

**三个 hook 的最终形态：**

| hook | 事件 | 副作用 | 类型 |
|------|------|--------|------|
| overseer | `tool_execution_end` | 计数 + drift 观察（.mypi/） | 内部 |
| trace | `turn_start`/`turn_end`/`tool_execution_start`/`tool_execution_end` | span 落盘（.mypi/traces/） | 内部 |
| compliance-self-check | `UserPromptSubmit`（kimi-code 事件，compat） | 信息提示（mypi 端 observe-only） | 双端兼容 |

**删除**：`tool-trace/`（职责并入 trace hook）、`.mypi/traces/tool-calls.jsonl`。

## 3. 接线（src/index.ts）

在创建 agent 之后、TUI 启动之前：

```typescript
// src/index.ts（新增）
import { loadHooks, HookRegistry, createHookBridge } from "./hooks/index.ts";
import { createCompatBridge } from "./hooks/compat.ts";

// —— hook 系统接线（v3）——
const { hooks, errors, skipped } = loadHooks(".agents/skills/mypi-hooks");
for (const e of errors) console.warn(`[hooks] 加载错误: ${e.path}: ${e.message}`);
const registry = new HookRegistry();
for (const h of hooks) registry.register(h);
const hookBridge = createHookBridge(agent, registry);
const compatBridge = createCompatBridge(agent, registry, { onUserSubmit: (input) => {/* 见 §7 */} });
// agent_end 时注销（可选，进程退出即释放）
```

- `agent.subscribe` 支持多监听器（agent.ts:36 push），与现有 TUI/session 订阅并行，互不影响
- 加载失败不影响 agent 启动（错误仅 warn，跳过该 hook）
- **不修改 agent.ts 主循环**（约束 3）

## 4. trace 记录端（trace hook）

### 4.1 为什么不需要扩展 AgentEvent

agent.ts 的工具执行是**严格串行**的（agent.ts:165 的 `for` 循环内：emit start → await execute → emit end），且 turn_start → turn_end 包裹所有工具调用。因此 trace hook 用**栈**即可正确重建 span 树，无需给 AgentEvent 加配对 id：

```
turn_start                  → 压 turn span
tool_execution_start        → 压 tool span（父 = 栈顶）
tool_execution_end          → 弹 tool span，end()
turn_end                    → 弹 turn span，end()
```

**llm span 不产生**：精确记录 LLM 调用耗时需要新增 `llm_call_start/end` 事件（改 agent loop，与零侵入冲突）。LLM 调用的 token 量级由 `context_usage` 事件写入 run span 的 attrs。

### 4.2 traceId = sessionId（跨会话稳定）

agent 主键模式下 sessionId = agentId（`~/.mypi/agents/{agentId}/`，session.ts:47），跨会话稳定。trace 落盘：

```
.mypi/traces/<traceId>.jsonl
```

**单 JSONL**：每行一个 span，append-only（pi 范式——一次读全量，坏行跳过容错崩溃半行；依据 research/2026-08-02-1953-eve-trace-data-structure.md 对比 pi/eve 后选定）。spanId 用递增序号，保证同 trace 内排序稳定。

### 4.3 handler.mjs 自包含（纯 JS）

handler.mjs 是独立 .mjs，**不能 import src/*.ts**。trace hook 自包含实现：

```
.agents/skills/mypi-hooks/trace/
├── hook.md        ← 声明（## On: turn_start/turn_end/tool_execution_start/tool_execution_end）
└── handler.mjs    ← 栈维护 + span 落盘（约 80 行，node:fs/node:path）
```

- span 格式（JSON）：`{traceId, spanId, parentSpanId, name, kind, startedAt, endedAt, duration, status, attrs}`
- **traceId 注入**：bridge 在派发时给 `HookEvent` 增加 `ctx: { sessionId }`（`createHookBridge` 增加 context provider 参数，`src/index.ts` 传入 agent 的 sessionId）。hook 事件契约只增字段，handler 通过 `hookEvent.ctx.sessionId` 取 traceId，无需自己探测
- 复用 tool-trace handler 的 `findProjectRoot` 逻辑定位 `.mypi/` 根

### 4.4 删除 agent.ts / llm.ts 内嵌 span

| 文件 | 删除内容 |
|------|---------|
| `src/agent.ts` | `import { createTracer, FileSpanCollector }`（12 行）、`import type Span`（13 行）、run() 内 collector/tracer 创建（68-69）、`turnSpan`/`llmSpan`/`toolSpan` 全部创建与 end 调用 |
| `src/llm.ts` | `import { tracerAls }`（6 行）、170/211 行的 `tracerAls.getStore()` token 记录 |
| `src/trace/` | 整个目录删除（types/tracer/collector/index）；span 格式约定由 trace hook 的 hook.md + trace CLI 的 README 承载 |

**tools 层 traceId 字段移除**：`src/tools/types/context.ts` 的 `traceId?` 字段、`src/tools/registry.ts:60` 的 `ctx.traceId` 传递一并删除。统一用 sessionId 作为跨会话标识，traceId 是消费层（CLI）重建/展示时的事，不属于运行时透传字段。

## 5. trace 消费端（built-in-cli/trace/）

仿 `built-in-cli/check/` 的包结构：

```
built-in-cli/trace/
├── package.json     ← @mypi/trace（bin: {"mypi-trace": "./bin/trace.js"}）
├── README.md        ← 用法 + span 格式约定（消费端承载格式事实源）
└── src/
    ├── types.ts     ← Span 类型（与 trace hook 的 JSON 格式对齐）
    ├── reader.ts    ← 读 .mypi/traces/，列 trace / 重建 span 树
    └── index.ts     ← 命令分发（ls / show / help --json）
```

命令（CLI Harness 标准：`help --json`、`--json` 输出、`{"status":"ok"|"error","code":"ERR_..."}`）：

- `mypi-trace ls [--json]` — 列 trace（traceId、sessionId、span 数、起止时间），新→旧
- `mypi-trace show <traceId|prefix> [--json]` — 重建 span 树（缩进/树状输出）
- `mypi-trace help --json` — 命令清单 + 参数 schema

参考 eve `trace.ts` 的解析语义（精确匹配 → 前缀匹配 → 歧义报错）。

## 6. compliance-self-check 双端兼容

### 6.1 双模式 handler（一份代码两端用）

`check.mjs` 改为**双模式单文件**：

```javascript
// 核心逻辑（单一事实源）
function runComplianceCheck({ projectRoot, input }) { ... }

// 模式 A：mypi 端（动态 import）
export function handle(hookEvent) {
  if (hookEvent.event.type !== "UserPromptSubmit") return;
  runComplianceCheck({ projectRoot: hookEvent.projectRoot, input: hookEvent.event.input });
}

// 模式 B：kimi-code 端（node check.mjs 拉起，读 stdin）
// main 分支：解析 stdin JSON 的 hook_event_name，UserPromptSubmit → runComplianceCheck
```

### 6.2 mypi 映射层（src/hooks/compat.ts，新增）

compat.ts 识别**双端兼容 hook**（hook.md 的 `## On` 声明 kimi-code 事件）并显式驱动：

| kimi-code 事件 | mypi 触发点 | mypi 端语义 |
|---------------|-------------|------------|
| `UserPromptSubmit` | 用户提交输入（index.ts `tui.onSubmit`，agent.run 前） | observe-only 信息提示（`console.warn`/stdout） |
| `Stop` | agent_end | **不阻断**（observe-only 硬约束）；可记录检查结果到审计日志，由人/check CLI 处置 |

### 6.3 loader 判别扩展

`src/hooks/loader.ts` 增加**第三类**：`compatible`（双端兼容）。

- 判别：目录含 `handler.mjs` **且** hook.md 的 `## On` 是 kimi-code 事件白名单（`UserPromptSubmit`/`Stop`/`PostToolUse` 等非 AgentEvent 事件）→ 计入 `result.compatible`，不参与普通 AgentEvent 派发
- `HookLoadResult` 增加 `compatible: Hook[]`（与 `skipped` 并列）
- 普通 hook 声明 kimi-code 事件 → 仍是 `ERR_HOOK_UNKNOWN_EVENT`（防止误声明）

### 6.4 副本合并与注册

- `.kimi-code/hooks/check.mjs`（完整版，含 Stop 阻断）→ **合并回** `.agents/skills/mypi-hooks/compliance-self-check/check.mjs`（双模式）
- 删除 `.kimi-code/hooks/check.mjs` 副本（单一事实源）
- 用户级 `~/.kimi-code/config.toml` 的 Stop hook `command` 改指向源路径
- `install.mjs`：**删除**（kimi-code 注册由人手动维护；与"项目自包含"一致——mypi 内部不做项目外安装）
- compliance 目录不含 install.mjs，判别为 compatible 的唯一依据是"On 节 kimi-code 事件"

## 7. 事件记录收敛后的最终格局

| 事件 | 记忆层（给 agent 恢复用） | 可观测层（给人/分析用） |
|------|--------------------------|------------------------|
| 用户输入 | wire.jsonl + sqlite | — |
| LLM 调用 | —（消息历史） | run span attrs（tokens，context_usage） |
| 工具调用 | wire.jsonl + sqlite | tool span（耗时/结果预览） |
| 会话生命周期 | wire.jsonl（agent_start/end） | run span 结构 |

- `tool-calls.jsonl` 删除（唯一冗余）
- wire/sqlite 双写是记忆层内部设计（wire 主、db 从），不动

## 8. overseer 修复

`overseer/hook.md`：
- 补 `> 创建日期` / `> 场景` 头部
- `## Check` / `## Action` / `## Gate` → 改为 `## Observe` / `## SideEffect`（v2 格式）
- handler.mjs 逻辑保留（计数 + drift 观察，纯本地规则无 LLM）

## 9. 边界（不做的事）

- **不改 agent.ts 主循环控制流**（只删除 trace 内嵌代码；事件发射现状不变）
- **不引入 llm_call_start/end 事件**（LLM 调用不产生独立 span）
- **不引入 OpenTelemetry 依赖**（mypi 无多 provider 需求；JSON 落盘 + CLI 读够用）
- **mypi 端不阻断**（Stop 阻断是 kimi-code 引擎能力，observe-only 硬约束）
- **不自动注册 kimi-code config.toml**（compliance 的双端注册由人手动维护，install.mjs 删除）
