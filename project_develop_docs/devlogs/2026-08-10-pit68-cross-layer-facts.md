# 坑 68：跨层事实取证不完整（事件语义臆断 + 消费链半截 + wire 形态错配）

> 创建日期: 2026-08-10 02:56
> 场景: plan 19 消费层投影补全——TransportEvent.thought_chunk + parseWsEvent StreamingDeltaEvent case + commands 透传

## 模块

openhands-client 事件模型（transport-openhands.ts / commands.ts / types.ts / 测试）

## 输入

- 壳 WS 新增事件 `StreamingDeltaEvent`（kimi thinking.delta 透传链）需要消费层投影
- 主 agent 只补了 parseWsEvent 入口 case + TransportEvent 类型 + 测试

## 输出问题（审查抓出 3 个同源问题）

1. **事件语义臆断**：注释写"回复增量走 agent_message_chunk"——实际壳回复增量走 `StreamingDeltaEvent.content` 通道（`agent_message_chunk`/`AgentMessageChunkEvent` 类在壳**零命中**，适配层该 case 对真实壳是死路径）；最终回复经 `MessageEvent` 聚合投影
2. **消费链改半截**：只补 transport 层投影（thought_chunk 到了 TransportEvent），`commands.ts handleTransportEvent` switch 无 case → 静默丢——OpenHandsClient 消费不到，serve 未来转发思考给主 agent 照样丢（"不留盲区"未达）
3. **测试 wire 形态错配**：测试用 `type:` 字段模拟壳事件——壳实际 `model_dump(mode="json", exclude_none=True)` 带 computed_field `kind`（无 type），且 null 字段缺席；测试走的是适配层 `type ?? kind` fallback 的 type 分支，真实 kind 分支从未被覆盖

## 根因

- 跨项目事实（壳事件语义）凭直觉臆断，没 grep 壳源码取证（event_service.py / streaming_delta.py / sockets.py）——项目已有正例：ACPToolCallEvent 工具名在 title 字段（acp_agent.py 取证注释），本次没照做
- 改事件模型只补入口，没追完整消费链（transport → commands → engine → 消费方）——openhands-client agent.md 已有"新增事件类型 → parseWsEvent 投影 + commands.ts 透传 emit"条目，软约束没拦住
- 测试模仿既有风格（旧测试都用 `type:`），没核对壳 wire 序列化事实

## 修复

- 注释改取证事实：content 通道本层不投影（transient UX 通道，最终回复经 MessageEvent 聚合投影 agent_message_chunk）
- commands.ts 补 `thought_chunk` case 透传 `engine.agent_thought`（types.ts EngineEvent 加类型）——透传做到引擎层，不留盲区
- 测试改 `kind:` 形态 + 去掉显式 `reasoning_content: null`（exclude_none）+ 补边界断言（空串 / 同帧双通道 content+reasoning → 只投影 reasoning）

## 预防

- 📖 **跨项目/跨层事实以源码取证为准**（事件语义、wire 形态、字段位置）——写注释/测试前先 grep 壳源码；正例：ACPToolCallEvent 工具名在 title 的取证注释（transport-openhands.ts:359-361）
- 📖 **改事件模型必追完整消费链**：transport（parseWsEvent）→ commands（handleTransportEvent）→ engine 类型 → 消费方，任何一环缺失 = 半截透传（agent.md 条目已存在，本次为自觉性缺口，登记强化候选）
- 📖 **新增事件测试先取证壳 wire**：本次结论已写进 transport-openhands.test.ts 注释（kind + exclude_none 形态），后续事件测试照此
