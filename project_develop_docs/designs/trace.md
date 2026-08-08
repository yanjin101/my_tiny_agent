# Trace 可观测性模块设计

> 创建日期: 2026-07-31 00:00
> 更新日期: 2026-08-05（扩展：壳内小脑链路记录端（subagent/tool span）+ 消费端 subagent 渲染）
> 场景: 实现 specs/trace.md 定义的 Span Tree 模型，替换扁平的工具调用日志

## 架构

```
记录端（hook / 事件订阅，observe-only）     存储               消费端（CLI Harness）
┌──────────────────────────┐   ┌────────────────┐   ┌──────────────────────────┐
│ .agents/skills/mypi-hooks │   │ .mypi/traces/  │   │ built-in-cli/trace/      │
│ /trace/handler.mjs       │   │ <traceId>.jsonl│   │ ├── src/index.ts  分发     │
│  订阅 5 个 AgentEvent     │──▶│  每行一个 span  │──▶│ ├── src/reader.ts 读+建树 │
│  栈重建 run/tool span 树  │   │  append-only   │   │ ├── src/html.ts   渲染    │
├──────────────────────────┤   │                │   │ └── src/types.ts  类型    │
│ src/openhands-client/    │   │                │   │                          │
│ trace-recorder.ts        │──▶│ computer-use-  │──▶│ （同一消费端，无感）       │
│  订阅 engine.*/signal.*  │   │ <sessionId>.jsonl│  └──────────────────────────┘
│  配对 subagent/tool span │   └────────────────┘
└──────────────────────────┘
```

- **记录端 A（内部）**：trace hook（observe-only 事件订阅），见 `.agents/skills/mypi-hooks/trace/hook.md`
- **记录端 B（壳内小脑链路）**：本次扩展核心，见下「壳内小脑链路记录端」
- **消费端**：mypi-trace CLI（同一消费端，两记录端共用）

## 核心类型

```typescript
// types.ts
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
  attrs: Record<string, unknown>;
}

/** 重建后的树节点（消费端内部结构） */
export interface SpanTreeNode {
  span: Span;
  children: SpanTreeNode[];
}
```

## 存储：单 JSONL（pi 范式）

`.mypi/traces/<traceId>.jsonl`，每行一个 span，append-only：

```
{"traceId":"agent-001","spanId":"0001","parentSpanId":null,"name":"run","kind":"run",...}
{"traceId":"agent-001","spanId":"0002","parentSpanId":"0001","name":"tool.exec","kind":"tool",...}
```

- 一次 readFile + 逐行 parse；坏行跳过（崩溃可能留下半行）
- spanId 递增序号，同 trace 内排序稳定 → 树重建按文件顺序连线
- traceId = sessionId（agent 主键模式下 = agentId，跨会话稳定；`anonymous` 兜底）
- **壳内链路文件**：`.mypi/traces/computer-use-<sessionId>.jsonl`——traceId 即 `computer-use-<sessionId>`，与内部链路同格式（同一消费端读取），仅 traceId 前缀区分来源

## 壳内小脑链路记录端（本次扩展）

### 事件源与 span 配对

记录端 B 订阅 OpenHandsClient 事件流（`engine.*` / `signal.*`），不直接依赖 Transport：
OpenHandsClient 已是全部壳事件的投影出口（`engine.tool_call` / `engine.state` / `engine.upgrade` /
`engine.output` / `signal.tool_progress` / `signal.usage`），recorder 只消费它——**不碰 Transport 层**，
避免与壳实现耦合（InMemoryTransport / OpenHandsTransport 均可记录）。

| 事件 | 触发 span | 说明 |
|------|----------|------|
| `engine.state` → RUNNING | 开 subagent 根 span | 一次 run 一个 subagent span（name=`subagent.run`，attrs 含 workflowRef/stage 起点） |
| `signal.tool_progress` | 开 tool 子 span | 屏幕工具调用开始（parentSpanId = 当前 subagent） |
| `engine.tool_call`（terminal） | 关 tool 子 span | 补 resultPreview/isError/duration；status 按 `isError`/`failed` 映射 |
| `engine.upgrade` | 记入 subagent attrs | 升级声明（level/reason）记录在根 span attrs（`upgrades[]`） |
| `engine.state` → FINISHED/IDLE | 关 subagent 根 span | 收尾：补 duration/stage 终点/status |

配对键：**tool_call_id**（signal.tool_progress 的 `tool_call_id` ↔ engine.tool_call 的 `tool_call_id`）。
进行中 tool span 存 Map<tool_call_id, span>；terminal 事件到达时取 map 关闭落盘。
若 terminal 无对应 start（如进程重启后的半程事件），补一个孤儿 tool span（parentSpanId 指向 subagent）落盘。

### 失败隔离

- recorder 内部 try/catch，任何失败只 `console.warn`，不冒泡（不改变壳控制面/agent loop）
- 落盘用 appendFileSync + mkdirSync（与 hook 同法），目录 `.mypi/traces/` 由 recorder 自建
- 事件乱序/缺失容忍：没有 start 的 terminal → 孤儿 span；没有 terminal 的 start → 留 pending（不补 error，等超时由消费端标注）

### 文件位置

`src/openhands-client/trace-recorder.ts`（新文件，模块内独立，不出 openhands-client 边界）。

## 消费端设计（本次新增）

### 1. 树重建（已有：reader.ts buildTree）

`buildTree(spans)` 按 `parentSpanId` 连线，返回 `SpanTreeNode[]`（嵌套结构，根 = 无父 span；孤儿挂根下）。**消费端的核心数据结构即嵌套树**——JSON 输出与 HTML 渲染都直接消费它，不各自重建。

### 2. show --json：嵌套 span 树 JSON（agent 读）

对齐 langsmith RunTree 语义（嵌套 `child_runs`，agent 零解析成本）：

```json
{
  "status": "ok",
  "data": {
    "traceId": "computer-use-9de97a06",
    "sessionId": "9de97a06-...",
    "spanCount": 5,
    "tree": [
      {
        "span": {
          "spanId": "0001",
          "name": "subagent.run",
          "kind": "subagent",
          "status": "ok",
          "duration": 6200,
          "startedAt": 1785494576838,
          "endedAt": 1785494576900,
          "attrs": { "workflowRef": "computer-use-v2", "stage": "E", "toolCount": 12 }
        },
        "children": [
          {
            "span": {
              "spanId": "0002",
              "name": "tool.exec",
              "kind": "tool",
              "status": "ok",
              "attrs": { "toolName": "screen-operator", "resultPreview": "ok", "isError": false }
            },
            "children": []
          }
        ]
      }
    ]
  }
}
```

对应 langsmith：`span.kind ≈ run_type`、`span.attrs ≈ inputs/outputs`、`children ≈ child_runs`。

**show 非 --json 模式**保留现有文本树（renderTree），结构 + 工具名 + 结果预览 + 错误标记 + 耗时。

### 3. html 命令：自包含单文件 HTML（人读，分两层读者）

`mypi-trace html <traceId>` → 输出 `traces-<traceId>.html`（或 stdout，参数定）——自包含单文件（内联 CSS/JS，无外部 CDN 依赖）：

- **小白摘要区（页首）**：从 subagent 根 span attrs 渲染——结论卡片（`conclusion` 含 errHits 醒目红标）、执行概况（workflowRef/stage/toolCount/耗时/升级数）、升级明细（`upgrades[]` 逐条 level/reason）、小脑推理（`reasoning` 折叠块）。无 subagent 根时优雅降级（不渲染摘要区）
- **决策链路区（页下）**：span 树——层级缩进 + 折叠/展开（`<details>` 语义或 JS toggle）+ 错误节点红标 + 耗时
- **每节点信息**：spanId、name、kind、耗时、状态；错误节点红标（status=error）+ errorMessage
- **决策载荷**：tool span 显示 toolName/resultPreview/isError；run span 显示 toolCount/tokens；subagent span 显示 workflowRef/stage/toolCount
- **数据注入**：span 树 JSON 内联到 `<script>` 中，前端渲染——不依赖后端

**subagent 渲染**（本次扩展）：`summary()` 增加 subagent 分支——显示 `workflowRef` + `stage` + 工具数；
根 span 名称前加徽标「小脑」（区分内部 run 与壳内 subagent），错误/升级计数红标。

### 4. 命令表（终态）

| 命令 | 输出 | 读者 |
|------|------|------|
| `mypi-trace ls [--json]` | trace 摘要列表 | 人 / Agent |
| `mypi-trace show <traceId> [--json]` | 文本树 / 嵌套 JSON 树 | 人 / Agent |
| `mypi-trace html <traceId>` | 自包含 HTML 文件 | 人 |
| `mypi-trace help --json` | 命令清单 + schema | Agent |

## 关键设计决策

### 决策 1: hook 记录 + CLI 消费（记录端/消费端分离）

记录端是 observe-only hook，消费端是可独立运行的 CLI。hook 只负责落盘原始 span；树重建、渲染、结构化输出全部在消费端 CLI——记录端零渲染负担，消费端可独立测试、可移植。

### 决策 2: 单 JSONL 存储（pi 范式，非 eve 每 span 一文件）

eve 每 span 一文件是 OTLP 标准 + 原子写，代价是读 N 个文件；mypi 无外部 OTel 消费需求，取 pi 的单 JSONL：append 写 + 一次读 + 坏行跳过。本地自包含可观测，数据不出本机。

### 决策 3: 结构化输出 = 嵌套树（对齐 langsmith RunTree）

`--json` 输出嵌套 `{span, children}` 而非扁平数组或文本行——agent/程序拿到即可遍历，零重建成本。当前 `show --json` 输出 `tree: [文本行]` 是缺陷，本次修正。

### 决策 4: HTML 自包含单文件

内联 CSS/JS + span 树 JSON 注入，单文件可分享、可离线打开、可归档。参考 pi export-html 的注入思路（但更简单：直接拼 HTML 字符串，无 base64 包袱）。

### 决策 5: 壳内链路复用同一 Span 格式与同一消费端（不新增前端）

壳内小脑链路（subagent/tool span）与 mypi 内部链路**同格式、同消费端**——traceId 前缀 `computer-use-` 区分来源，消费端（reader/html）无感读取。不做壳内专用前端（OpenHands 前端样式只作可视化参考，不引入其代码），仅 html.ts 增 subagent 渲染分支。

### 决策 6: recorder 订阅 OpenHandsClient 事件投影，不碰 Transport

记录端 B 消费 `engine.*` / `signal.*`（OpenHandsClient 已投影的壳事件出口），不直接订阅 Transport——
InMemoryTransport / OpenHandsTransport 均可记录，且 recorder 与壳实现解耦（替换 Transport 不影响 trace）。

### 决策 7: 失败隔离（与 hook 同语义）

recorder 任何失败只 warn 不冒泡——不改变壳控制面/agent loop；事件缺失容忍（孤儿 span / pending）而非报错。

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 读取 JSONL、重建 span 树 | 记录事件（hook 的事） |
| 文本/JSON/HTML 三种渲染 | 分析 trace 数据（未来独立工具） |
| 提供 CLI Harness 合规接口 | 运行时 UI 展示（交给 TUI） |
| 错误码（ERR_TRACE_*） | session 日志（wire 继续保留） |
