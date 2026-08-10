# goal_control 工具

下发目标/控制官方 goal 循环（**goal 命令的封装**，plan 27——用户拍板：computer_use 工具 = goal 命令封装，不用保留 computer_use 名字）。主 agent 经此工具驱动 openhands-mcp 被管会话（壳 + 小脑 kimi acp）的后台自治 goal loop。

## 前置

openhands-mcp service 已起（HTTP JSON API，service manager 托管 8130）：`OPENHANDS_MCP_URL`（默认 `http://127.0.0.1:8130`）。未起时用 `mytiny-service start` 拉起。

## 动作（goal 子操作）

| action | 语义 | 关键参数 |
|--------|------|---------|
| `start` | 下发 objective 启动官方后台自治 goal loop（壳驱动小脑反复迭代） | `objective`（必填）/ `max-iterations`（可选，官方默认 10） |
| `stop` | 停 goal loop 不删会话（可 resume） | — |
| `resume` | 续跑已停的 goal loop | — |

## 请求/响应

`fetch POST {OPENHANDS_MCP_URL}/api/command`，body `{name:"goal", args:{action, objective?, "max-iterations"?}}` → 返回 `{status, data}`（openhands-mcp service 契约；错误 `{status:"error", code, message}` 透传）。

## 错误

- 本工具层（不发请求）：start 缺 objective → `[ERR_OPENHANDS_TOOL_GOAL] goal_control start 需要 objective`（isError 返回）
- openhands-mcp service 未起：连接拒绝（先用 `mytiny-service start` 起，或手动 `openhands-mcp --http --port 8130`）
- openhands-mcp 命令层错误透传：goal 命令返回 `{status:"error", code, message}`（`ERR_OPENHANDS_MCP_*` 如 ERR_MISSING_GOAL_OBJECTIVE / ERR_OPENHANDS_MCP_UNKNOWN_CMD）→ 包装为 `[ERR_OPENHANDS_TOOL_GOAL] {code} {message}`
