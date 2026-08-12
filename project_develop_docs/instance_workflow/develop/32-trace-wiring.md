# Instance Workflow: 32-trace-wiring — trace 记录端接线（openhands-mcp 挂 TraceRecorder + events 服务端落盘）

> 创建日期: 2026-08-12 00:20
> 场景: e2e 验证暴露 trace 记录端未接线（plan 30 落地但无生产挂载）——conversations/ 不生成（TraceRecorder 无实例）、events/ 不生成（落盘靠浏览器观测页）。用户拍板（2026-08-12）：先补 trace 接线再重测。

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | 🔄 进行中 |
| Design | ⬜ 待做 |
| Plan | ⬜ 待做 |
| Implement | ⬜ 待做 |
| Review | ⬜ 待做 |
| Verify | ⬜ 待做 |

## 本任务判据/验收要点

1. openhands-mcp http-server（长驻）goal 会话挂 TraceRecorder——client 从 call 级 → goal 会话级（goal loop 期间保持连接），落盘 `.mypi/traces/conversations/conversation-{sessionId}.jsonl`（run 根 + tool span）；goal stop/cleanup 时 dispose recorder + close client
2. brain-dashboard-server 服务端 WS 落盘 events/——Node 24 全局 WebSocket 连壳 `/sockets/events/{sessionId}`，原始事件 append 落盘 `.mypi/traces/events/{sessionId}.jsonl`（不依赖浏览器观测页）
3. e2e 重测：goal 闭环完成后 conversations/ + events/ 都生成真实数据；`mytiny-trace review conversation-{id} --json` 输出指标
4. 测试 + verify --strict 全绿

## 关键决策/上下文（防压缩丢失）

- **e2e 实证（2026-08-12）**：goal 下发成功（真实壳会话 90616976，大脑执行正常 running）但 trace 未生成——TraceRecorder 无生产接线（审查 🟡-4 实证）、events 靠浏览器转发（观测页没开）
- **openhands-mcp client 是 call 级**（runCommand 每次创建 → handler → close，04 三审 🔴-2 防 WS keep-alive 挂住进程）——TraceRecorder 需长驻事件流 → goal 会话 client 改 session 级（http-server 长驻持有）
- **brain-dashboard-server 在 built-in-cli/service/**（独立包，module-boundaries 严禁 import src/openhands-client）——events 落盘用 Node 24 全局 WebSocket（零外部依赖），不 import src
- 原始事件 = agent-server WS `/sockets/events/{sessionId}` 事件原样（event 语义）

## 待确认项

- openhands-mcp goal 会话 client 改 session 级的影响面（CLI 模式仍 call 级？——trace 记录仅 HTTP 长驻模式有效）
