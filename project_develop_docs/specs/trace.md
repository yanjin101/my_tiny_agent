# mypi 可观测性接口（Observability Interface）规格

> 创建日期: 2026-07-31 00:00
> 更新日期: 2026-08-11（重构：存储目录分层 `conversations/agent_core/events` + span 命名对齐 `run/round` + 记录端 C 原始事件落盘——用户拍板 trace 重构，术语表同步登记 `event`/`conversation`/`agent core`）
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
`run` span（2026-08-11 由 `subagent` 改名对齐 openhands-sdk），其下的屏幕工具调用 = `tool` 子 span，
与 mypi 内部链路同格式、同消费端。

**两种 trace 机制（2026-08-11 用户拍板）**：trace 分两种并存——
① **span 树（结构化转录）**：judge/review 消费（工具调用/耗时/成败的摘要视图）；
② **原始事件（event）**：全量事件流，审计/重放/重投影用，信息完整（含思考/出入参）。
记录端各自落盘，消费端按需读取。

## 架构定位

可观测性分**记录端**与**消费端**，职责分离（依据 eve 可观测性研究）：

```
记录端（observe-only hook / 事件订阅）    存储（单 JSONL，目录分层）          消费端（CLI）
AgentEvent ──→ trace hook ──→ .mypi/traces/agent_core/<traceId>.jsonl ──→ mypi-trace ls/show/html
 订阅 5 事件      栈重建 span 树      每行一个 span，append-only    文本/JSON/HTML 回放

壳内链路（computer-use）：
OpenHandsClient 事件 ──→ trace recorder ──→ .mypi/traces/conversations/conversation-<sessionId>.jsonl
 订阅 engine.*/signal.*    配对 run/tool span（2026-08-11：原 subagent → run）      同一 Span 格式

原始事件（2026-08-11 新增记录端 C）：
agent-server WS 事件 ──→ brain-dashboard ──→ .mypi/traces/events/<sessionId>.jsonl
 实时消费（观测面本职）     顺手原样落盘（不加工）       一行一个原始事件（event 语义）
```

- **记录端 A（mypi 内部）**：内部 hook（`.agents/skills/mypi-hooks/trace/`），订阅 AgentEvent，observe-only 不干预 loop——落盘 `agent_core/`
- **记录端 B（壳内小脑链路）**：`src/openhands-client/` 内 trace recorder，订阅 OpenHandsClient 事件流，配对出 run/tool span——落盘 `conversations/`
- **记录端 C（原始事件，2026-08-11 新增）**：`src/openhands-client/brain-dashboard/` 实时消费 agent-server WS 事件时**顺手原样落盘**（不加工、不删除字段），落盘 `events/`——忠实记录，供审计/重放/重投影
- **消费端**：`built-in-cli/trace/`（CLI Harness 标准），读取 JSONL 重建树

**记录端接线（生产挂载，2026-08-12 plan 32——e2e 验证实证未接线）**：记录端需**生产挂载**才有数据（e2e 实证：goal 真实壳会话跑完，conversations/ 无新 trace、events/ 不存在）：

- **记录端 B 挂载（openhands-mcp）**：openhands-mcp http-server（长驻）goal 会话**持有 client**（call 级 → goal 会话级：goal loop 期间保持连接，不随命令 close）→ 挂 `TraceRecorder({client, dir: .mypi/traces/conversations/})` → 落盘 conversations/；goal stop/cleanup 时 dispose recorder + close client。CLI 模式（一次命令进程退出）无法记录后台 loop——trace 记录仅 HTTP 长驻模式有效
- **记录端 C 挂载（brain-dashboard-server 服务端）**：brain-dashboard-server（built-in-cli/service/ 独立包，module-boundaries 不 import src）用 **Node 24 全局 WebSocket** 连壳 `/sockets/events/{sessionId}`（零外部依赖）→ 原始事件 append 落盘 events/——**不依赖浏览器观测页**（原方案 app.js 转发，观测页没开即无数据）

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
export type SpanKind = "run" | "round" | "llm" | "tool" | "internal";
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

- `kind = "run"`：**壳会话一次 run()**（交互级，2026-08-11 由 `subagent` 改名对齐 openhands-sdk `run()`——小脑一次执行 = run span；attrs 含 `subagentType` / `stage` / 阶段汇报 / `conclusion` / `errHits`）
- `kind = "round"`：**一轮循环**（迭代级，2026-08-11 由 `run` 改名对齐术语表 `round`——src/agent.ts `for (round...)` 一轮 = round span；attrs 含 `toolCount` / `tokens` / `percent`）
- `kind = "tool"`：一次工具调用，attrs 含 `toolName` / `resultPreview` / `isError`
- `kind = "llm"` / `"internal"`：预留（结构角色语义见 `built-in-cli/trace/README.md`「span.kind 语义表」；本规范不强制实现，为未来 span 场景准备）

**命名对齐（2026-08-11 用户拍板，术语表依据）**：`run` = 交互级（openhands-sdk `run()`：处理消息直到 FINISHED）、`round` = 迭代级（一轮循环：调 LLM → 解析 → 执行工具 → 结果回填）。**禁止**用 `subagent` 作为根 span 名（实为壳会话一次 run，非真子 agent；TraceRecorder 已改名 run）；**禁止**用 `run` 表达迭代级（那是 round）。

## 消费端需求

CLI 需提供三种回放形态，覆盖两类读者：

| 命令 | 读者 | 形态 |
|------|------|------|
| `show <traceId>` | 人（终端） | 文本树：层级 + 工具名 + 结果预览 + 错误标记 + 耗时 |
| `show <traceId> --json` | Agent / 程序 | **嵌套 span 树 JSON**（对齐 langsmith RunTree：`{span, children}` 递归） |
| `html <traceId>` | 人（浏览器） | 自包含单文件 HTML：树 + 展开详情 + 错误红标 + 耗时 |

**结构化输出要求（agent 读）**：`--json` 必须输出**嵌套树**而非文本行数组——
agent/程序零重建成本直接遍历（对齐 langsmith 的 `child_runs` 嵌套语义）。

**目录遍历（2026-08-11 目录分层适配）**：CLI 读取递归遍历 `.mypi/traces/` 三个子目录
（`conversations/` / `agent_core/` / `events/`）——`ls` 按目录分组展示（trace 对象类型：
壳会话 / 引擎实例 / 原始事件），`show`/`html` 按 traceId 前缀定位文件（`conversation-*` 在
`conversations/`、`agent_*` 在 `agent_core/`、纯 uuid 在 `events/`）。原始事件文件不参与
span 树重建（`show` 对 `events/` 文件输出原始事件流视图，`span-builder` 从原始事件重建 span 树为后续能力）。

**HTML 输出要求（人读，分两层读者）**：自包含单文件（内联 CSS/JS，无外部依赖），
span 树可折叠展开、错误节点红标、显示每个 span 的耗时与决策载荷。

**HTML 分层（2026-08-05 增补）**：同一份 HTML 服务两类读者——
- **小白摘要区（页首）**：任务结论卡片（从 run 根 span 的 `conclusion` attrs 渲染，errHits 醒目）、
  执行概况（workflowRef/stage/工具数/耗时/升级数）、升级明细、小脑推理（折叠）。
  读者看结论，不用懂 span 树。
- **决策链路区（页下，开发者）**：span 树 + 折叠展开 + 错误红标 + 耗时——定位瓶颈/回放决策用。
- 无 run 根 span 的 trace（纯内部链路）只渲染决策链路区，摘要区优雅降级。

**review 复盘聚合（2026-08-11 新增，plan 31）**：`review <traceId>` 子命令——读 span 树 trace 聚合
**重要信息指标**（workflow 迭代闭环的"证据"），JSON 输出（CLI Harness 契约）供大脑（主 agent）
做 C1-C4 判定（策略迭代闭环，design §8.6）：

```
ReviewResult {
  ok, error?, traceId, workflowVersion?,
  totalMs, stepCount, avgStepMs,        // 耗时/步数/每步均耗
  slowestTools[], failedTools[],        // 最慢 top5 / 失败工具
  perceiveQuality,                       // screen_perceive* 感知质量（ocr_count/errHits）
  toolCallCounts                         // 按工具名分组计数
}
```

- **根 span 找法**：`kind === "run"`（plan 30 命名对齐后；原 review.ts 是 subagent）
- **确定性占比 trivial（2026-08-11 用户拍板）**：review 只做**指标记录**（纯聚合，可预期可测试）——
  **不做 C1/C4 程序预判、不做跨轮对比**（那需要历史存储，复杂化）；C1-C4 判定与修订方向
  **全靠 agent**（动态决策：根因语义/回归理解/方向选择）。
- **行为规范（软约束）**：agent 修改 workflow 前先 `review` 拿指标作证据（有理有据）；
  workflow 版本块（§8.7 闭环记忆）记录修订时附 review 证据引用。

## 存储格式

持久化到 `.mypi/traces/` 下**三个子目录**（2026-08-11 目录分层，目录名对齐术语表）：

```
.mypi/traces/
├── conversations/   ← 壳会话 span 树（记录端 B：TraceRecorder）conversation-<sessionId>.jsonl
├── agent_core/      ← 引擎实例 span 树（记录端 A：trace hook）agent_<agentId>.jsonl
└── events/          ← 原始事件（记录端 C：brain-dashboard）<sessionId>.jsonl
```

- **span 树文件**（conversations/ + agent_core/）：单 JSONL，每行一个 span，append-only（pi 范式——一次读全量，坏行跳过容错崩溃半行）
- **原始事件文件**（events/）：单 JSONL，每行一个原始事件（agent-server WS 事件原样，`event` 语义——忠实记录，不加工）
- spanId 为递增序号（同 trace 内排序稳定）
- **壳内链路文件命名**：`conversation-<sessionId>.jsonl`（会话是唯一关联键；一次 run 一个 run 根 span，多次 run 同文件追加；2026-08-11 由 `computer-use-` 前缀改名）
- **存量迁移**：`computer-use-*.jsonl` / `agent_*.jsonl`（2026-08-11 前旧格式）归档，不迁移

## 约束

- 零第三方依赖（只用 Node.js 内置 API）
- 记录端 observe-only：只读事件、只写 span 文件，不拦截、不阻断、不注入
- 记录端失败仅打印警告，绝不冒泡（不改变 agent loop / 壳控制面）
- 存储文件 append-only，不修改已写入的 span
- `attrs` 不限制字段名和类型，由消费方自己解析
- 结构化输出（--json）必须是嵌套树，禁止输出需二次解析的文本行
- 记录端 B（壳内）复用同一 Span 格式与同一消费端——不新增格式、不新增前端
