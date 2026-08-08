# Postmortem / 审查：OpenHandsTransport（2026-08-04）

> 创建日期: 2026-08-04 10:00
> 场景: OpenHandsTransport（agent-server REST/WS client）实现后的 code-review 审查结论（5 支柱框架）。🔴 已修复；🟡/💭 落盘追踪，真实 agent-server 接入时处理。

## 审查范围

- `src/openhands-client/transport-openhands.ts`（ITransport 实现：REST/WS client + 事件解析）
- `src/openhands-client/transport-openhands.test.ts`（12 测试）
- `src/openhands-client/types.ts`（TransportEvent 增补 state_update + tool_name）

## 审查结论

### 🔴 已修复（阻塞项）

| # | 问题 | 修复 |
|---|------|------|
| 1 | `tool_call_terminal` 的 TransportEvent 类型**缺 `tool_name` 字段**——commands.ts 已使用 `ev.tool_name`（engine.tool_call 需要），但 types.ts 定义漏了；tsx（esbuild 不查类型）能跑，`tsc --noEmit` 报 TS2339 | types.ts 补 `tool_name: string`；连带修测试类型断言（usage 比较、mock fetchImpl 签名） |

### 🟡 待真实 agent-server 接入时处理（建议项）

| # | 问题 | 说明 |
|---|------|------|
| 2 | `request()` 错误时只报 status，未读服务端 detail | 排障时拿不到服务端错误信息；接入时读 `res.text()` 附进错误 |
| 3 | `parseWsEvent` 的 tool_call status 取值（running/success/error/completed/failed）按常见值推断 | 需按 OpenHands 实际事件形状取证（ACPToolCallEvent 的 status 枚举）——保留待真实事件样本确认 |
| 4 | ~~`run` 端点请求体按 `{content, run}` 推断~~ | ✅ **已取证修正（2026-08-04）**：sessionPrompt → `POST /{id}/events`（SendMessageRequest{role,content,run}，event_router.send_message）；sessionResume → `POST /{id}/run`（空 body，conversation_router.run_conversation）——design §3.5.3 已更新，mock 单测锁定 |
| 5 | ~~`approvePermission` 为占位（记录调用，不发起真实审批）~~ | ✅ **已取证实现（2026-08-04）**：`POST /{id}/events/respond_to_confirmation`（ConfirmationResponseRequest{accept, reason}，event_router.respond_to_confirmation）——design §3.5.3 已更新 |
| 6 | WS 断线重连未实现（onerror/onclose 仅记录） | 真实接入时补（对齐 OpenHands `_maybe_signal_activity` + WebSocketCallbackClient 重连语义） |

### 💭 小改进（可选）

| # | 问题 |
|---|------|
| 7 | 测试未覆盖错误路径（fetch 非 2xx → 抛错）与 WS auth 首消息（apiKey 注入时发送 auth JSON） |
| 8 | `mcp_config`（screen 工具服务）结构按 `settings/model.py` 待取证——当前仅透传构造参数 |

## 修复验证

- `npx tsc --noEmit`：通过（修复前 9 个类型错误）
- `npx tsx test/run-all.ts`：openhands-client 23 + transport-openhands 14（+2 真实字段测试），全过
- `npm run check`：18 项 0 错误 0 警告

## 真实壳接入补充（2026-08-04，smoke:real-shell 验证）

真实 agent-server 冒烟暴露 2 个 mock 假设偏差，已修正：

| # | 偏差（mock vs 真实壳） | 修正 |
|---|----------------------|------|
| 9 | `ConversationStateUpdateEvent` 字段 mock 用 `{status}`，真实是 `{key, value}`（execution_status 在 value 内） | transport 解析改为 `value?.execution_status ?? ...` 兜底；补测试 |
| 10 | kimi 回复载体 = OpenHands 原生 `MessageEvent`（`llm_message.content`），mock 只测了 `agent_message_chunk` | transport 新增 MessageEvent → agent_message_chunk 投影；空文本不投影；补测试 |

验证结果：sessionNew（ACPAgent + spawn kimi acp）→ sessionPrompt → WS 事件流（状态 idle + kimi 回复 2 消息块）→ close 全通。

## 后续

- 真实壳已接入（design §3.5.5 L4 完成，§11 问题 11 解除）
- 剩余 🟡2-3、6（错误 detail 读取 / tool_call status 真实样本 / WS 断线重连）——真实工具调用场景（screen 工具经壳转发）补验证时处理
- screen 工具服务经壳 mcpServers 转发给小脑的端到端（D-T-3 剩余）
