# Trace 可观测性模块设计

> 创建日期: 2026-07-31 00:00
> 更新日期: 2026-08-11（重构：存储目录分层 conversations/agent_core/events + span 命名对齐 run/round + 记录端 C 原始事件落盘）
> 场景: 实现 specs/trace.md 定义的 Span Tree 模型，替换扁平的工具调用日志

## 架构

```
记录端（hook / 事件订阅，observe-only）     存储（单 JSONL，目录分层）        消费端（CLI Harness）
┌──────────────────────────┐   ┌────────────────────────┐   ┌──────────────────────────┐
│ .agents/skills/mypi-hooks │   │ .mypi/traces/          │   │ built-in-cli/trace/      │
│ /trace/handler.mjs       │   │ ├── agent_core/        │   │ ├── src/index.ts  分发     │
│  订阅 5 个 AgentEvent     │──▶│ │   agent_<id>.jsonl   │──▶│ ├── src/reader.ts 读+建树 │
│  栈重建 round/tool span 树│   │ │   （round 根）        │   │ ├── src/html.ts   渲染    │
├──────────────────────────┤   │ ├── conversations/     │   │ └── src/types.ts  类型    │
│ src/openhands-client/    │   │ │   conversation-<sid> │   │                          │
│ trace-recorder.ts        │──▶│ │   （run 根）          │──▶│ （同一消费端，无感）       │
│  订阅 engine.*/signal.*  │   │ └── events/            │   └──────────────────────────┘
│  配对 run/tool span      │   │     <sessionId>.jsonl  │
└──────────────────────────┘   │     （原始事件）        │
   brain-dashboard（记录端 C）──▶│                        │
   实时消费 agent-server WS     │                        │
   顺手原样落盘原始事件          └────────────────────────┘
```

- **记录端 A（内部）**：trace hook（observe-only 事件订阅），落盘 `agent_core/`——`round` 根 + `tool` 子 span，见 `.agents/skills/mypi-hooks/trace/hook.md`
- **记录端 B（壳内小脑链路）**：trace recorder，落盘 `conversations/`——`run` 根 + `tool` 子 span，见下「壳内小脑链路记录端」
- **记录端 C（原始事件，2026-08-11 新增）**：brain-dashboard 实时消费 agent-server WS 事件时顺手原样落盘 `events/`（不加工、不删除字段）——忠实记录，供审计/重放/重投影
- **消费端**：mypi-trace CLI（同一消费端，三记录端共用）

## 核心类型

```typescript
// types.ts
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
  attrs: Record<string, unknown>;
}

/** 重建后的树节点（消费端内部结构） */
export interface SpanTreeNode {
  span: Span;
  children: SpanTreeNode[];
}
```

**kind 语义（2026-08-11 对齐，术语表依据）**：
- `run` = **壳会话一次 run()**（交互级，TraceRecorder 根，对齐 openhands-sdk `run()`——处理消息直到 FINISHED；原 `subagent` 改名，非真子 agent）
- `round` = **一轮循环**（迭代级，trace hook 根，对齐术语表 `round`——调 LLM → 解析 → 执行工具 → 结果回填；原 `run` 改名）
- `tool` = 一次工具调用；`llm` / `internal` 预留

## 存储：单 JSONL（pi 范式），目录分层

`.mypi/traces/` 下三个子目录（2026-08-11 目录分层，目录名对齐术语表）：

```
.mypi/traces/
├── conversations/   ← 壳会话 span 树（记录端 B：TraceRecorder）conversation-<sessionId>.jsonl
├── agent_core/      ← 引擎实例 span 树（记录端 A：trace hook）agent_<agentId>.jsonl
└── events/          ← 原始事件（记录端 C：brain-dashboard）<sessionId>.jsonl
```

每行一个 span / 原始事件，append-only：

```
{"traceId":"conversation-abc","spanId":"0001","parentSpanId":null,"name":"run","kind":"run",...}
{"traceId":"conversation-abc","spanId":"0002","parentSpanId":"0001","name":"tool.exec","kind":"tool",...}
```

- 一次 readFile + 逐行 parse；坏行跳过（崩溃可能留下半行）
- spanId 递增序号，同 trace 内排序稳定 → 树重建按文件顺序连线
- **壳内链路文件**：`.mypi/traces/conversations/conversation-<sessionId>.jsonl`——traceId 即 `conversation-<sessionId>`（2026-08-11 由 `computer-use-` 前缀改名），与内部链路同格式（同一消费端读取），目录 + 前缀区分来源
- **原始事件文件**：`.mypi/traces/events/<sessionId>.jsonl`——一行一个 agent-server WS 原始事件（`event` 语义，不加工），供审计/重放/重投影
- **存量**：2026-08-11 前旧格式（`computer-use-*.jsonl` / `agent_*.jsonl` 根目录）归档，不迁移

## 壳内小脑链路记录端（本次扩展）

### 事件源与 span 配对

记录端 B 订阅 OpenHandsClient 事件流（`engine.*` / `signal.*`），不直接依赖 Transport：
OpenHandsClient 已是全部壳事件的投影出口（`engine.tool_call` / `engine.state` / `engine.upgrade` /
`engine.output` / `signal.tool_progress` / `signal.usage`），recorder 只消费它——**不碰 Transport 层**，
避免与壳实现耦合（InMemoryTransport / OpenHandsTransport 均可记录）。

| 事件 | 触发 span | 说明 |
|------|----------|------|
| `engine.state` → RUNNING | 开 run 根 span | 一次 run 一个 run span（name=`run`，2026-08-11 由 `subagent.run` 改名，attrs 含 workflowRef/stage 起点） |
| `signal.tool_progress` | 开 tool 子 span | 屏幕工具调用开始（parentSpanId = 当前 run 根） |
| `engine.tool_call`（terminal） | 关 tool 子 span | 补 resultPreview/isError/duration；status 按 `isError`/`failed` 映射 |
| `engine.upgrade` | 记入 run attrs | 升级声明（level/reason）记录在根 span attrs（`upgrades[]`） |
| `engine.state` → FINISHED/IDLE | 关 run 根 span | 收尾：补 duration/stage 终点/status |

配对键：**tool_call_id**（signal.tool_progress 的 `tool_call_id` ↔ engine.tool_call 的 `tool_call_id`）。
进行中 tool span 存 Map<tool_call_id, span>；terminal 事件到达时取 map 关闭落盘。
若 terminal 无对应 start（如进程重启后的半程事件），补一个孤儿 tool span（parentSpanId 指向 run 根）落盘。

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
    "traceId": "conversation-9de97a06",
    "sessionId": "9de97a06-...",
    "spanCount": 5,
    "tree": [
      {
        "span": {
          "spanId": "0001",
          "name": "run",
          "kind": "run",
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

`mypi-trace html <traceId>` → 输出 `.mypi/traces/html/traces-<traceId>.html`（默认，决策 8 根目录不混放文件；`--out` 可指定）——自包含单文件（内联 CSS/JS，无外部 CDN 依赖）：

- **小白摘要区（页首）**：从 run 根 span attrs 渲染——结论卡片（`conclusion` 含 errHits 醒目红标）、执行概况（workflowRef/stage/toolCount/耗时/升级数）、升级明细（`upgrades[]` 逐条 level/reason）、小脑推理（`reasoning` 折叠块）。无 run 根时优雅降级（不渲染摘要区）
- **决策链路区（页下）**：span 树——层级缩进 + 折叠/展开（`<details>` 语义或 JS toggle）+ 错误节点红标 + 耗时
- **每节点信息**：spanId、name、kind、耗时、状态；错误节点红标（status=error）+ errorMessage
- **决策载荷**：tool span 显示 toolName/resultPreview/isError；round span 显示 toolCount/tokens；run span 显示 workflowRef/stage/toolCount
- **数据注入**：span 树 JSON 内联到 `<script>` 中，前端渲染——不依赖后端

**run/round 渲染**（2026-08-11 对齐）：`summary()` 处理两类根——`run` 根（壳会话，显示 `workflowRef` + `stage` + 工具数，徽标「小脑」）与 `round` 根（引擎迭代，显示 toolCount/tokens，徽标「引擎」）；错误/升级计数红标。

### 4. 命令表（终态）

| 命令 | 输出 | 读者 |
|------|------|------|
| `mypi-trace ls [--json]` | trace 摘要列表（按目录分组：conversations/agent_core/events，2026-08-11） | 人 / Agent |
| `mypi-trace show <traceId> [--json]` | 文本树 / 嵌套 JSON 树（events/ 文件输出原始事件流视图） | 人 / Agent |
| `mypi-trace html <traceId>` | 自包含 HTML 文件 | 人 |
| `mypi-trace review <traceId> [--json]` | 复盘聚合指标 JSON（workflow 迭代闭环证据，2026-08-11 plan 31） | Agent（大脑 C1-C4 判定输入） |
| `mypi-trace help --json` | 命令清单 + schema | Agent |

## review 复盘聚合（2026-08-11 新增，plan 31）

**定位**：workflow 迭代闭环的"指标证据"——每轮 e2e 完成后，大脑跑 `review <traceId>` 拿聚合指标，做 C1-C4 判定（收益递减/卡点/回归/预算上限），决定是否修订 workflow（design §8.6 策略迭代闭环）。

**聚合函数（对齐原项目 openhand_service/review.ts analyzeTrace，移植适配）**：

```typescript
// built-in-cli/trace/src/review.ts
export interface ReviewResult {
  ok: boolean;
  error?: string;
  traceId: string;
  workflowVersion?: string;        // run 根 span attrs.workflowVersion（复盘按版本聚合）
  totalMs: number;                 // 根 span 耗时（无根 = 首末 span 时间差）
  stepCount: number;               // tool span 数
  avgStepMs: number;               // totalMs / stepCount
  slowestTools: Array<{ tool: string; count: number; avgMs: number; totalMs: number }>; // top5 平均耗时降序
  failedTools: Array<{ tool: string; count: number; statuses: string[] }>;              // status=error 聚合
  perceiveQuality: { perceiveCount: number; avgOcrCount: number; errHitsNonEmptyCount: number };
  toolCallCounts: Record<string, number>;
}
export function analyzeTrace(spans: Span[]): ReviewResult;  // 纯函数，span 数组输入
```

- **根 span 找法**：`kind === "run"`（plan 30 命名对齐；原 review.ts 按 `subagent`）
- **感知质量**：`screen_perceive*` 工具 span 的 `ocr_count` / `errHits` attrs（e2e 场景，无则 0）
- **workflowVersion**：run 根 span `attrs.workflowVersion`（旧 trace 无此字段则 undefined）

**混合驱动边界（2026-08-11 用户拍板）**：

| 环节 | 归属 | 说明 |
|------|------|------|
| 指标聚合（analyzeTrace） | 确定性工程 | 纯计算，trivial——只做重要信息指标记录 |
| C1/C4 预判、跨轮对比 | **不做** | 用户拍板"确定性占比尽可能 trivial 不要复杂化"——不做程序预判 |
| C1-C4 判定 + 修订方向 | Agent | 根因语义/回归理解/方向选择 = 动态决策 |
| workflow 修改有理有据 | 软约束 | agent 修改 workflow 前先 review 拿证据；版本块记录附 review 引用 |

**行为规范（软约束，文档级）**：大脑修改 workflow 前必须 `mytiny-trace review <traceId> --json` 拿指标作证据；workflow 版本块（§8.7 闭环记忆）修订时记录"基于哪次 review 证据"——无证据不得修改（有理有据）。

## 记录端接线（生产挂载，2026-08-12 plan 32）

**背景**：e2e 验证实证记录端未接线——goal 真实壳会话（90616976）跑完，conversations/ 无新 trace（TraceRecorder 无生产实例）、events/ 不存在（落盘靠浏览器观测页转发，观测页没开）。plan 30 落地了记录端实现但**无生产挂载**。

### 记录端 B 挂载（openhands-mcp，conversations/ span 树）

**问题**：openhands-mcp client 是 **call 级**（runCommand 每次创建 → handler → close——04 三审 🔴-2 防 WS keep-alive 挂住进程）。goal 是后台自治 loop（agent-server 侧跑），goal start 命令完成 client.close() → TraceRecorder 事件源消失。

**改造**：goal 会话 client 从 call 级 → **goal 会话级**（仅 HTTP 长驻模式）：

```
http-server（长驻 8130）
  goal start → makeClient（transport 连壳）→ new TraceRecorder({client, dir: conversations/})
              → 保持 client 不 close（goal loop 期间壳事件持续流入 → recorder 落盘）
  goal stop / cleanup / finish → recorder.dispose() → client.close()
```

- TraceRecorder 订阅 `client.onEngine/onSignal`（事件投影）——goal loop 期间事件流持续 → run/tool span 落盘 `conversations/conversation-{sessionId}.jsonl`
- **CLI 模式（一次命令进程退出）无法记录后台 loop**——trace 记录仅 HTTP 长驻模式有效（http-server 是 service 托管常驻，goal 场景天然走它）
- 职责：openhands-mcp 持有 recorder 生命周期（goal 会话级，scope 原语：随会话销毁）

### 记录端 C 挂载（brain-dashboard-server 服务端，events/ 原始事件）

**问题**：原方案 app.js（浏览器）转发事件到服务端落盘——**观测页没开即无数据**（e2e 实证）。

**改造**：brain-dashboard-server（8124 长驻，built-in-cli/service/ 独立包）**服务端直连壳 WS**：

```
brain-dashboard-server（长驻 8124）
  轮询壳 REST /api/sessions（复用现有转发）→ 取 active/running 会话
  → Node 24 全局 WebSocket 连壳 ws://127.0.0.1:8000/sockets/events/{sessionId}
  → onmessage 原始事件 append 落盘 .mypi/traces/events/{sessionId}.jsonl
  会话结束/壳不可达 → 断开清理（重连兜底）
```

- **Node 24 全局 WebSocket**（undici 内置）——零外部依赖（node:http 同源，module-boundaries 合规——不 import src）
- **不依赖浏览器观测页**（服务端独立落盘）
- 幂等：已连同一会话不重连；断开自动重连（防壳重启丢事件）

### 边界

- openhands-mcp 只管 conversations/（span 树，TraceRecorder）；brain-dashboard-server 只管 events/（原始事件）——两记录端独立落盘，消费端（CLI/review）按目录读
- 不新增服务：复用现有 http-server（8130）+ brain-dashboard-server（8124）常驻进程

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

壳内小脑链路（run/tool span）与 mypi 内部链路**同格式、同消费端**——目录 `conversations/` + traceId 前缀 `conversation-`（2026-08-11 由 `computer-use-` 改名）区分来源，消费端（reader/html）无感读取。不做壳内专用前端（OpenHands 前端样式只作可视化参考，不引入其代码），仅 html.ts 增 run 渲染分支。

### 决策 6: recorder 订阅 OpenHandsClient 事件投影，不碰 Transport

记录端 B 消费 `engine.*` / `signal.*`（OpenHandsClient 已投影的壳事件出口），不直接订阅 Transport——
InMemoryTransport / OpenHandsTransport 均可记录，且 recorder 与壳实现解耦（替换 Transport 不影响 trace）。

### 决策 7: 失败隔离（与 hook 同语义）

recorder 任何失败只 warn 不冒泡——不改变壳控制面/agent loop；事件缺失容忍（孤儿 span / pending）而非报错。

### 决策 8: 存储目录分层（2026-08-11 用户拍板）

`.mypi/traces/` 下三个子目录按**trace 对象**分：`conversations/`（壳会话 span 树）/ `agent_core/`（引擎实例 span 树）/ `events/`（原始事件）——根目录不再混放文件。目录名对齐术语表词条（`conversation` / `agent core` / `event`）。**不按格式合并**：computer-use-*（壳会话）与 agent_*（引擎实例）对象不同（多 agent 容器 vs 单实例），不放同一目录（用户拍板"computer-use 是多 agent 的"——取证后修正：conversation = 一个 agent 的完整容器，与引擎实例仍是不同对象）。

### 决策 9: span 命名对齐（2026-08-11 用户拍板）

- TraceRecorder 根 span `subagent` → `run`：实为壳会话一次 run()（交互级，对齐 openhands-sdk `run()`——local_conversation.py "Runs the conversation until the agent finishes"），非真子 agent（onState RUNNING→FINISHED 开/关根）
- trace hook run span `run` → `round`：实为迭代级（src/agent.ts `for (round...)` 内 turn_start 压入），对齐术语表 `round`（一轮循环）
- 防两个 `run` 撞名（一个交互级一个迭代级）

### 决策 10: 两种 trace 机制并存（2026-08-11 用户拍板）

span 树（结构化转录，judge/review 消费）+ 原始事件（event 全量，审计/重放）**并存**——不统一、不互相取代。原始事件由记录端 C（brain-dashboard 实时消费顺手落盘）产生，信息完整（含思考/出入参）；span 树由记录端 A/B 产生，轻量摘要。judge/review 不需要原始事件（span 够用），原始事件是"保险柜"（审计/重放/重投影）。

### 决策 11: 存量数据归档（2026-08-11 用户拍板）

2026-08-11 前旧格式（根目录 `computer-use-*.jsonl` / `agent_*.jsonl` / `traces-*.html`）**归档不迁移**——历史会话不补投影，重新端到端测试生成新格式数据。

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 读取 JSONL、重建 span 树 | 记录事件（hook 的事） |
| 文本/JSON/HTML 三种渲染 | 分析 trace 数据（未来独立工具） |
| 提供 CLI Harness 合规接口 | 运行时 UI 展示（交给 TUI） |
| 错误码（ERR_TRACE_*） | session 日志（wire 继续保留） |
