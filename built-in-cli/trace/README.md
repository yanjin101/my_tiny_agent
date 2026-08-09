# mytiny-trace

my_tiny_agent 可观测性消费 CLI——读取 `.mypi/traces/` 的 span 数据，列 trace / 重建 span 树。

## 是什么

记录端是 `.agents/skills/mypi-hooks/trace/`（内部 hook）：订阅 `turn_start`/`turn_end`/`tool_execution_start`/`tool_execution_end`/`context_usage`，用栈重建 run/tool span 树并落盘。本 CLI 是**消费端**（依据 eve 可观测性研究：hook 记录 + CLI 消费）。

## 目录布局与 span 格式

```
.mypi/traces/<traceId>.jsonl
```

- **traceId = sessionId**（agent 主键模式下 = agentId，跨会话稳定；`anonymous` 表示无 session 上下文）
- **单 JSONL**：每行一个 span，append-only（pi 范式——一次读全量，坏行跳过容错崩溃半行）
- span JSON 结构（每行）：

```json
{"traceId": "agent-001", "spanId": "0001", "parentSpanId": null, "name": "run", "kind": "run", "startedAt": 1785494576838, "endedAt": 1785494576900, "duration": 62, "status": "ok", "attrs": { "toolCount": 2, "tokens": 3000 }}
```

- `kind`：结构角色（span 在决策树中的类型），语义表见下节

### span.kind 语义表（结构角色）

`kind` 是 span 的**结构角色**——回答"这个 span 在决策树里是什么"。与决策归属（谁做的决策：agent 独立 / 人参与）是正交维度（后者见 attrs 扩展预留）。

| kind | 结构角色 | 触发事件 | 状态 |
|------|---------|---------|------|
| `run` | 一次交互（round 级聚合 span，含工具数/tokens 汇总） | `turn_start` / `turn_end` | ✅ 已实现 |
| `tool` | 一次工具调用（attrs：`toolName` / `resultPreview` / `isError`） | `tool_execution_start` / `tool_execution_end` | ✅ 已实现 |
| `llm` | 一次模型调用 | —（v3 定案不产生 llm span，token 记在 run attrs） | ⏸ 预留 |
| `subagent` | 一个子 Agent 运行（attrs：`subagentType` / `task`） | — | ⏸ 预留 |
| `internal` | 内部操作（非用户可见） | — | ⏸ 预留 |
- spanId 为递增序号（同 trace 内排序稳定）

## 命令

| 命令 | 说明 |
|------|------|
| `mytiny-trace ls [--json]` | 列 trace（traceId/sessionId/span 数/起止时间），新→旧 |
| `mytiny-trace show <traceId\|前缀> [--json]` | 重建 span 树（精确 → 前缀 → 歧义报错）；文本树给人读，`--json` 输出**嵌套 span 树**给 Agent 读 |
| `mytiny-trace html <traceId\|前缀> [--out <path>]` | 生成自包含 HTML 决策链路视图（人读，树 + 展开详情 + 错误红标 + 耗时），默认输出 `traces-<traceId>.html` |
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

- `ERR_TRACE_MISSING_ID` — show/html 缺 traceId
- `ERR_TRACE_NOT_FOUND` — 无匹配 trace 或引用歧义
- `ERR_TRACE_WRITE_HTML` — html 输出文件写入失败
