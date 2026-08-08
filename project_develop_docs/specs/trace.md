# mypi 可观测性接口（Observability Interface）规格

> 创建日期: 2026-07-31 00:00
> 更新日期: 2026-08-05（扩展：壳内小脑链路纳入 trace——computer-use 场景 e2e 后补可观测性，subagent kind 从预留转落地）
> 场景: 调研 eve 后的架构决策，原 compliance-self-check hook 需要更完善的观测数据支撑审计，并为 subagent（壳内小脑）和 span 分析做准备

## 业务场景

mypi Agent 运行过程中产生大量事件（LLM 调用、工具执行、子 Agent 运行等），
但这些事件的结构是扁平的、不可关联的。没有树形追踪 ID，
就无法回答"这个工具调用是哪个 LLM 发起的？这个子 Agent 是哪一轮启动的？整个请求的瓶颈在哪？"

本规范定义一个可扩展的可观测性接口，用 Span Tree 模型来关联所有操作，
并提供消费端 CLI 让人类与 Agent 都能回放决策链路。

**壳内小脑链路（2026-08-05 扩展）**：computer-use 场景下小脑是壳（OpenHands）内的
被管 agent（kimi acp），其工具调用/阶段汇报发生在壳进程内，mypi 内部 hook
（订阅 AgentEvent）**看不到**这条链路——e2e 时大脑无法回答"小脑现在执行到哪个工具、
卡在哪一步"。本规范将壳内小脑链路纳入同一 Span Tree：小脑一次 run = 一个
`subagent` span，其下的屏幕工具调用 = `tool` 子 span，与 mypi 内部链路同格式、同消费端。

## 架构定位

可观测性分**记录端**与**消费端**，职责分离（依据 eve 可观测性研究）：

```
记录端（observe-only hook / 事件订阅）    存储（单 JSONL）            消费端（CLI）
AgentEvent ──→ trace hook ──→ .mypi/traces/<traceId>.jsonl ──→ mypi-trace ls/show/html
 订阅 5 事件      栈重建 span 树      每行一个 span，append-only    文本/JSON/HTML 回放

壳内链路（computer-use）：
OpenHandsClient 事件 ──→ trace recorder ──→ .mypi/traces/computer-use-<sessionId>.jsonl
 订阅 engine.*/signal.*    配对 subagent/tool span      同一 Span 格式
```

- **记录端 A（mypi 内部）**：内部 hook（`.agents/skills/mypi-hooks/trace/`），订阅 AgentEvent，observe-only 不干预 loop
- **记录端 B（壳内小脑链路）**：`src/openhands-client/` 内 trace recorder，订阅 OpenHandsClient 事件流，配对出 subagent/tool span——同格式落盘，消费端无感
- **消费端**：`built-in-cli/trace/`（CLI Harness 标准），读取 JSONL 重建树

## 核心概念

```
Trace = 一次 agent 交互会话产生的完整 Span 树（traceId = sessionId）
        ↓
Span  = 一个操作单元（一次工具执行 / 一轮交互 / 未来：LLM 调用、子 Agent）
        ↓
       通过 parentSpanId 组成树
```

每条 Span 记录一个操作的完整生命周期：开始、结束、耗时、状态、决策载荷（attrs）。

## 类型定义

```typescript
export type SpanKind = "run" | "llm" | "tool" | "subagent" | "internal";
export type SpanStatus = "ok" | "error" | "pending";

export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: SpanKind;
  startedAt: number;
  endedAt?: number;
  duration?: number;
  status: SpanStatus;
  errorMessage?: string;
  attrs: Record<string, unknown>;  // 扩展属性包 — 决策载荷（工具名/结果/tokens 等）
}
```

- `kind = "run"`：一轮交互（round 级聚合 span）
- `kind = "tool"`：一次工具调用，attrs 含 `toolName` / `resultPreview` / `isError`
- `kind = "subagent"`：一个子 Agent 运行（2026-08-05 落地：壳内小脑一次 run = subagent span，attrs 含 `subagentType` / `stage` / 阶段汇报）
- `kind = "llm"` / `"internal"`：预留（结构角色语义见 `built-in-cli/trace/README.md`「span.kind 语义表」；本规范不强制实现，为未来 span 场景准备）

## 消费端需求

CLI 需提供三种回放形态，覆盖两类读者：

| 命令 | 读者 | 形态 |
|------|------|------|
| `show <traceId>` | 人（终端） | 文本树：层级 + 工具名 + 结果预览 + 错误标记 + 耗时 |
| `show <traceId> --json` | Agent / 程序 | **嵌套 span 树 JSON**（对齐 langsmith RunTree：`{span, children}` 递归） |
| `html <traceId>` | 人（浏览器） | 自包含单文件 HTML：树 + 展开详情 + 错误红标 + 耗时 |

**结构化输出要求（agent 读）**：`--json` 必须输出**嵌套树**而非文本行数组——
agent/程序零重建成本直接遍历（对齐 langsmith 的 `child_runs` 嵌套语义）。

**HTML 输出要求（人读，分两层读者）**：自包含单文件（内联 CSS/JS，无外部依赖），
span 树可折叠展开、错误节点红标、显示每个 span 的耗时与决策载荷。

**HTML 分层（2026-08-05 增补）**：同一份 HTML 服务两类读者——
- **小白摘要区（页首）**：任务结论卡片（从 subagent 根 span 的 `conclusion` attrs 渲染，errHits 醒目）、
  执行概况（workflowRef/stage/工具数/耗时/升级数）、升级明细、小脑推理（折叠）。
  读者看结论，不用懂 span 树。
- **决策链路区（页下，开发者）**：span 树 + 折叠展开 + 错误红标 + 耗时——定位瓶颈/回放决策用。
- 无 subagent 根 span 的 trace（纯内部链路）只渲染决策链路区，摘要区优雅降级。

## 存储格式

持久化到 `.mypi/traces/<traceId>.jsonl`：

```json
{"traceId": "agent-001", "spanId": "0001", "parentSpanId": null, "name": "run", "kind": "run", "startedAt": 1785494576838, "endedAt": 1785494576900, "duration": 62, "status": "ok", "attrs": { "toolCount": 2, "tokens": 3000 }}
```

- **单 JSONL**：每行一个 span，append-only（pi 范式——一次读全量，坏行跳过容错崩溃半行）
- spanId 为递增序号（同 trace 内排序稳定）
- **壳内链路文件命名**：`computer-use-<sessionId>.jsonl`（会话是唯一关联键；一次 run 一个 subagent 根 span，多次 run 同文件追加）

## 约束

- 零第三方依赖（只用 Node.js 内置 API）
- 记录端 observe-only：只读事件、只写 span 文件，不拦截、不阻断、不注入
- 记录端失败仅打印警告，绝不冒泡（不改变 agent loop / 壳控制面）
- 存储文件 append-only，不修改已写入的 span
- `attrs` 不限制字段名和类型，由消费方自己解析
- 结构化输出（--json）必须是嵌套树，禁止输出需二次解析的文本行
- 记录端 B（壳内）复用同一 Span 格式与同一消费端——不新增格式、不新增前端
