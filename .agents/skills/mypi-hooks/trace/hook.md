# Hook: Trace 记录

> 创建日期: 2026-08-02 09:30
> 场景: mypi 可观测性记录端——订阅 AgentEvent 重建 span 树并落盘 `.mypi/traces/`（依据 eve 可观测性研究：hook 记录 + CLI 消费）

## On
turn_start
turn_end
tool_execution_start
tool_execution_end
context_usage

## Observe
用栈重建 run/tool span 树（agent 工具执行严格串行，栈即可正确配对）：
1. `turn_start` → 压入 run span
2. `tool_execution_start` → 压入 tool span（父 = 栈顶）
3. `tool_execution_end` → 弹出 tool span，end()
4. `turn_end` → 弹出 run span，end()
5. `context_usage` → 记录最近一次 tokens，`turn_end` 时写入 run span attrs

traceId = `hookEvent.ctx.sessionId`（agent 主键模式下 = agentId，跨会话稳定）。

## SideEffect
- 写 `.mypi/traces/<traceId>.jsonl`（单 JSONL，每行一个 span，append-only；读时容错坏行）
- span 格式：`{traceId, spanId, parentSpanId, name, kind, startedAt, endedAt, duration, status, attrs}`
- 不读取、不修改其他文件；失败仅打印警告，不影响 agent loop
