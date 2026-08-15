# mytiny-trace

my_tiny_agent 可观测性消费 CLI——读取 `.mypi/traces/` 的 span 数据，列 trace / 重建 span 树。

## 是什么

记录端是 `.agents/skills/mypi-hooks/trace/`（内部 hook）：订阅 `turn_start`/`turn_end`/`tool_execution_start`/`tool_execution_end`/`context_usage`，用栈重建 round/tool span 树并落盘。本 CLI 是**消费端**（依据 eve 可观测性研究：hook 记录 + CLI 消费）。**三种记录源**（plan 30 目录分层，2026-08-11）：trace hook（引擎实例，`agent_core/`）+ TraceRecorder（壳会话，`conversations/`）+ brain-dashboard（原始事件，`events/`）。

## 目录布局与 span 格式

```
.mypi/traces/
├── conversations/   ← 壳会话 span 树（TraceRecorder）conversation-<sessionId>.jsonl，run 根
├── agent_core/      ← 引擎实例 span 树（trace hook）agent_<agentId>.jsonl，round 根
└── events/          ← 原始事件（brain-dashboard）<sessionId>.jsonl，一行一个原始事件
```

- **单 JSONL**：每行一个 span / 原始事件，append-only（pi 范式——一次读全量，坏行跳过容错崩溃半行）
- span JSON 结构（每行）：

```json
{"traceId": "conversation-abc", "spanId": "0001", "parentSpanId": null, "name": "run", "kind": "run", "startedAt": 1785494576838, "endedAt": 1785494576900, "duration": 62, "status": "ok", "attrs": { "toolCount": 2, "tokens": 3000 }}
```

- `kind`：结构角色（span 在决策树中的类型），语义表见下节
- `events/` 文件：原始事件流（`event` 语义），不参与 span 树重建——`show` 输出原始事件流视图

### span.kind 语义表（结构角色）

`kind` 是 span 的**结构角色**——回答"这个 span 在决策树里是什么"。与决策归属（谁做的决策：agent 独立 / 人参与）是正交维度（后者见 attrs 扩展预留）。

| kind | 结构角色 | 触发事件 | 状态 |
|------|---------|---------|------|
| `run` | 壳会话一次 run()（交互级，对齐 openhands-sdk `run()`；attrs：`subagentType`/`stage`/`conclusion`/`errHits`/`upgrades`） | `engine.state` RUNNING→FINISHED/IDLE | ✅ 已实现 |
| `round` | 一轮循环（迭代级，对齐术语表 `round`；attrs：`toolCount`/`tokens`/`percent`） | `turn_start` / `turn_end` | ✅ 已实现 |
| `tool` | 一次工具调用（attrs：`toolName` / `resultPreview` / `isError`） | `tool_execution_start` / `tool_execution_end` / `signal.tool_progress` | ✅ 已实现 |
| `llm` | 一次模型调用 | —（v3 定案不产生 llm span，token 记在 run attrs） | ⏸ 预留 |
| `internal` | 内部操作（非用户可见） | — | ⏸ 预留 |
- spanId 为递增序号（同 trace 内排序稳定）

## 命令

| 命令 | 说明 |
|------|------|
| `mytiny-trace ls [--json]` | 列 trace（traceId/sessionId/span 数/起止时间），新→旧，**按目录分组**（壳会话 conversations/ / 引擎实例 agent_core/ / 原始事件 events/） |
| `mytiny-trace show <traceId\|前缀> [--json]` | 重建 span 树（精确 → 前缀 → 歧义报错）；文本树给人读，`--json` 输出**嵌套 span 树**给 Agent 读；`events/` 组 traceId 输出**原始事件流视图**（`--json`：`{eventCount, events[]}`） |
| `mytiny-trace html <traceId\|前缀> [--out <path>]` | 生成自包含 HTML 决策链路视图（人读，树 + 展开详情 + 错误红标 + 耗时），默认输出 `.mypi/traces/html/traces-<traceId>.html`（决策 8：根目录不混放文件，plan 30）；仅支持 span 树 trace（`events/` 组拒绝，复用 `ERR_TRACE_NOT_FOUND`） |
| `mytiny-trace review <traceId\|前缀> [--json]` | **复盘聚合指标**（workflow 迭代闭环证据，plan 31 + plan 67）：span 树 trace → totalMs/stepCount/avgStepMs/slowestTools/failedTools/perceiveQuality/toolCallCounts/workflowVersion + **toolCategoryCounts（工具分类占比）**；**events/ 原始事件 trace（plan 67 方案 A）→ 思考指纹分析**（reasoning_content 按时间间隙聚类 → 首句风格/词频/p50 块长/可见回复/Good. 首行 + 工具分类占比）。JSON/文本输出。Agent（大脑）读它做 C1-C4 判定（策略迭代闭环） |
| `mytiny-trace help --json` | 命令清单 + 参数 schema（CLI Harness 标准） |

JSON 输出遵循 CLI Harness 契约：`{"status":"ok","data":...}` 或 `{"status":"error","code":"ERR_...","message":"..."}`。

### show --json 的嵌套树结构（Agent 读，对齐 langsmith RunTree）

`tree` 字段是**嵌套 `{span, children}` 结构**（非文本行数组）——Agent/程序拿到即可遍历，零重建成本：

```json
{
  "status": "ok",
  "data": {
    "traceId": "agent-001",
    "spanCount": 5,
    "tree": [
      { "span": { "spanId": "0001", "name": "run", "kind": "run", "status": "ok", "attrs": { "toolCount": 2, "tokens": 3000 } },
        "children": [
          { "span": { "spanId": "0002", "name": "tool.exec", "kind": "tool", "attrs": { "toolName": "Bash", "isError": false } },
            "children": [] }
        ] }
    ]
  }
}
```

对应 langsmith RunTree：`span.kind ≈ run_type`、`span.attrs ≈ inputs/outputs`、`children ≈ child_runs`。

## 运行

```bash
npx tsx --import ./bin/register-raw-text-loader.mjs built-in-cli/trace/bin/trace.js ls --json
```

（或在 package.json 注册 `"trace": "npx tsx ... bin/trace.js"` 后 `npm run trace`）

## 错误码

- `ERR_TRACE_MISSING_ID` — show/html/review 缺 traceId
- `ERR_TRACE_NOT_FOUND` — 无匹配 trace 或引用歧义（html 对 events/ 组拒绝——不参与 span 树重建；review 自 plan 67 起支持 events/ 思考指纹分析）
- `ERR_TRACE_WRITE_HTML` — html 输出文件写入失败

## review 复盘聚合（plan 31）

**定位**：workflow 迭代闭环的"指标证据"——每轮 e2e 完成后，大脑跑 `review <traceId> --json` 拿聚合指标，做 C1-C4 判定（收益递减/卡点/回归/预算上限），决定是否修订 workflow。根 span 找法 `kind === "run"`（plan 30 命名对齐）。

**混合驱动边界（2026-08-11 用户拍板）**：
- **确定性工程（trivial）**：review 只做**重要信息指标记录**（纯聚合：耗时/步数/最慢/失败/感知质量/版本）——不做 C1/C4 程序预判、不做跨轮对比
- **Agent 动态决策**：C1-C4 判定 + 修订方向全靠 agent（根因语义/回归理解/方向选择）
- **行为规范（软约束）**：agent 修改 workflow 前先 `review` 拿指标作证据（有理有据）；workflow 版本块修订时附 review 证据引用——无证据不得修改

## 思考指纹分析（plan 67 方案 A——review events/ 原始事件）

**定位**：观测"大脑在想什么、想得够不够"——复刻 dsh-anchored-standard 调研的轨迹指纹口径（modeltest docs/v4.1，research/2026-08-15-1640-dsh-anchored-standard.md）。数据源 = `.mypi/traces/events/<sessionId>.jsonl` 的 `reasoning_content`（流式碎片）。

**口径（对齐 dsh）**：
- **按块聚类**：reasoning 碎片按时间间隙 >1s 聚类成块（一轮内碎片毫秒级连续）——词频按块统计，非全会话拼接
- **词频**：大小写不敏感边界匹配（we/let's/let me/I 英文 + 我们/让我们/让我/我 中文）
- **p50 块长**：reasoning 块字符数中位数（minimal 235 vs standard 437——短块 = 协作轨迹）
- **首句风格**：首块首句分类（we 协作 / let_me 被动服务 / other）
- **Good./Great./Excellent. 首行计数**：minimal scaffold 话语策略
- **可见回复数**：type=text 完成态流式块计数（minimal 全程 1 次 vs standard 55 次）

**输出**（`review <events-traceId> --json` 的 `thoughtFingerprint` + `toolCategoryCounts`）：

```json
{
  "thoughtFingerprint": { "firstStyle": "let_me", "blocks": 609, "p50Chars": 822, "we": 6, "letMe": 154, "i": 1193, "goodFirstLines": 0, "visibleReplies": 0 },
  "toolCategoryCounts": { "cu_act 动作": 555, "cu_observe 观察": 241, "cu_status 状态": 20, "other": 138 }
}
```

**用途**：plan 66 A/B 实测（扁平 vs 嵌套工具面）的轨迹风格判据——let me 高 + 长块 = 被动服务轨迹（需工具面收敛）；we 高 + 短块 = 协作轨迹。确定性统计（review.ts 纯函数），风格判定归 Agent。
