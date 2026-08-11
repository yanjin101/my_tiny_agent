# Hook: Trace 记录

> 创建日期: 2026-08-02 09:30
> 场景: mypi 可观测性记录端——订阅 AgentEvent 重建 span 树并落盘 `.mypi/traces/agent_core/`（依据 eve 可观测性研究：hook 记录 + CLI 消费；目录分层与 round 命名对齐，plan 30）

## On
turn_start
turn_end
tool_execution_start
tool_execution_end
context_usage

## Observe
用栈重建 round/tool span 树（agent 工具执行严格串行，栈即可正确配对）：
1. `turn_start` → 压入 round span（迭代级，对齐术语表 `round`——src/agent.ts `for (round...)` 内 emit）
2. `tool_execution_start` → 压入 tool span（父 = 栈顶）
3. `tool_execution_end` → 弹出 tool span，end()
4. `turn_end` → 弹出 round span，end()
5. `context_usage` → 记录最近一次 tokens，`turn_end` 时写入 round span attrs

traceId = `agent_${hookEvent.ctx.sessionId}`（`agent_` 前缀对齐 spec `agent_<agentId>.jsonl` + 消费端 reader 前缀解析；agent 主键模式下 sessionId = agentId，跨会话稳定）。

## SideEffect
- 写 `.mypi/traces/agent_core/<traceId>.jsonl`（单 JSONL，每行一个 span，append-only；读时容错坏行）
- span 格式：`{traceId, spanId, parentSpanId, name, kind, startedAt, endedAt, duration, status, attrs}`
- 不读取、不修改其他文件；失败仅打印警告，不影响 agent loop
