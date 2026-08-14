# pit93：观测页大脑思考逐字重复输出——防御性修复

> 创建日期: 2026-08-15 17:20
> 场景: 用户报告观测页（8124）大脑思考流"复盘复盘三三写写点点全部全部落落盘盘成功"逐字重复（01:14:29 实时观察）。

## 调查过程（全链路取证，2026-08-15）

| 环节 | 取证结论 |
|------|---------|
| 壳 WS 事件推送 | `sockets.py events_socket`：默认 `resend_mode=None` 不重放历史；StreamingDeltaEvent.reasoning_content = kimi thinking.delta（增量，`_thought_streaming_callback`） |
| 新订阅者 | `subscribe_to_events` 只推 state_update 快照（非历史/非累积） |
| wire 日志（记录端 C） | `brain-dashboard-server` 服务端 WS 直连 + **原样 append**（无去重）——01:13-01:14 片段拼接正常无重复（id 全唯一、增量） |
| 思考持久化 | `event_service.py:1006`：**deltas 到达订阅者但不持久化**——REST 历史无思考事件，loadHistory 无双写 |
| 历史加载 | browser-test 实测 brain-feed 无重复模式 |
| 前端拼接 | `brainThinking` `textContent += delta`（增量拼接，方向正确） |

**数据链路全程无重复**——用户看到的逐字×2 无法从静态证据复现（可能：壳实时瞬时推送异常 / 浏览器渲染 / 会话差异）。

## 修复（防御性，两层，无副作用）

1. **事件 id 去重**：`handleEvent` 开头 `processedEventIds` Set——同一事件 id 只处理一次（防壳 WS 重复推送 / 历史+实时双渲染）
2. **brainThinking 累积模式防重**：delta 与思考块尾相同内容 → 跳过（防壳某场景推"已输出全量"而非增量导致 `+=` 逐字重复）

## 预防

- 🔒 代码已修（两层防御，node --check 过 + browser-test 实测正常）
- 📖 若用户再遇复现：需记录当时观测页选中的会话 id + 完整截图（数据链路已证无重复，剩浏览器渲染/壳瞬时异常假设）

## 状态

- 已修复（防御性）；根因未 100% 定位（静态证据显示链路无重复）
