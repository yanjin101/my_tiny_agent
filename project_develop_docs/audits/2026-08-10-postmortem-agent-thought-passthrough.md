# 2026-08-10-postmortem-agent-thought-passthrough（plan 19 复盘）

> 时间：2026-08-10
> 场景: plan 19（AgentThoughtChunk 透传验证 + 消费层投影）闭环后的过程复盘——审查报错根因、决策同步、坑预防分流
> 关联：plan 19-agent-thought-passthrough（AgentThoughtChunk 透传验证 + 消费层投影）
> 审查报告：audits/2026-08-10-agent-thought-passthrough-review.md（成对）

## 1. 过程回顾

plan 19 目标 = 观测页大脑思考链路（kimi thinking.delta → ACP agent_thought_chunk → 壳 AgentThoughtChunk → StreamingDeltaEvent → 观测页）端到端验证 + 消费层投影补全。

- 静态取证结论：链路三方代码均完整（kimi acp-adapter / 壳 acp_agent + event_service / 观测页 brain-dashboard.html），**缺的是验证 + 本项目消费层投影**
- 端到端实测：壳 WS 发布 StreamingDeltaEvent 3 轮（第 2 轮 22/24 reasoning_content 非空；第 1/3 轮 reasoning 空但链路仍发 SDE）——**通道工作，kimi 非每次产思考**（降级属预期）
- 消费层补投影：TransportEvent.thought_chunk + parseWsEvent case + commands 透传 engine.agent_thought + 测试 3 组断言
- 双路对抗式审查：3🔴 + 7🟡 + 5💭，全部处置

## 2. 审查报错根因分析（哪些可避免）

| 报错 | 根因 | 能否避免 | 预防分流 |
|------|------|---------|---------|
| plan 19 日期缺 HH:MM | 建 plan 时凭记忆写日期，没查模板/惯例（其余 plan 均带时分） | ✅ 能——建 plan 时对照 template.md 或既有 plan 头部 | check docCompleteness 已强制（🔒）——建完就跑 check 即发现 |
| `turn-step.ts` 禁用词 | 反引号豁免条件实际是"引号直接包裹词本身"，`turn-step` 后接 `-` 不豁免；审查 agent 断言"反引号即豁免"（它没细看豁免条件），我照单全收未验证 | ✅ 能——审查建议落地后重跑 check 验证（本次第 2 次 strict check 才暴露） | 📖 审查建议不能盲信，落地必重跑 check 自证 |
| 注释事实错误（"回复增量走 agent_message_chunk"） | 写注释凭直觉臆断，没查壳源码——实际壳回复增量走 StreamingDeltaEvent.content，agent_message_chunk 类壳不存在 | ✅ 能——跨项目事实（壳事件语义）必须以源码取证为准（项目已有先例：ACPToolCallEvent 工具名在 title 的取证注释） | 📖 跨项目事件语义写注释前先 grep 壳源码（event_service.py / streaming_delta.py） |
| 透传半途而废（thought_chunk 停在 TransportEvent） | 只补了入口（parseWsEvent），没追消费链（commands.ts handleTransportEvent switch 无 case → 静默丢） | ✅ 能——改事件模型必须追完整链：transport → commands → engine → 消费方（agent.md 已有"parseWsEvent 投影 + commands.ts 透传 emit"提示，但软约束没拦住） | 📖 openhands-client agent.md 该条已存在——本次是自觉性缺口；考虑把"事件类型新增 checklist"写进 commands.ts 注释锚点 |
| 测试用 type: 形态 | 凭既有测试风格模仿（旧测试都用 type:），没核对壳真实 wire（kind + exclude_none） | ✅ 能——新增事件测试前先取证壳 wire 形态 | 📖 壳 wire 事实（kind/exclude_none）已写进新测试注释，后续事件测试照此 |
| 功能代码注释嵌 plan 号/统计 | 把验证结论写进类型注释（"plan 19 端到端验证 22/24"） | ✅ 能——功能代码注释只写链路语义，验证结论放 spec/audits | check no-process-timestamp 未报（无日期），靠自觉——审查 💭 提醒后已修 |
| check 全绿假象（exit 0 有 error） | runner 默认不 --strict，error 时 exit 恒 0，肉眼核对输出才知道有 error | ✅ 能——闭环验证命令写死 --strict | plan 19 验收 4 已固化为 `npm run check -- --strict`（可机检）；check skill/develop-workflow 文档可补"闭环验证用 --strict"提示 |

## 3. 决策同步

- 待办 1（AgentThoughtChunk 透传）实质 = 验证 + 消费层投影，非壳侧改造（壳侧已实现）——spec §5/design §8 已更新
- 消费层投影做"彻底"（thought_chunk → engine.agent_thought 透传），不做半截——决策依据："接口解耦不留盲区"（审查 🟡-2 采纳）
- content 通道（回复增量）本层不投影——transient UX 通道，最终回复经 MessageEvent 聚合，可接受边界（审查 🟡-1/🟡-4 确认）

## 4. 坑预防分流

| 坑 | 分流去向 |
|----|---------|
| 审查建议盲信（turn-step 豁免误判） | 📖 案例留档（本 postmortem）——审查结论落地必重跑 check 自证 |
| 跨项目事件语义臆断（回复增量通道） | 📖 案例留档 + transport-openhands.ts 注释已改为取证事实 |
| 事件模型改半截（漏 commands 透传） | 📖 openhands-client agent.md 已有对应条目（本次自觉性缺口，登记本 postmortem 供后续强化） |
| check 无 --strict 的假绿盲区 | 🔒 plan 19 验收命令已固化 --strict；check skill 补"闭环验证 --strict"提示（📖 待办） |
| kimi thinking 非每次产出 | 📖 spec §5/design §8 caveat 已登记（观测面板降级属预期，非 bug） |

## 5. 总结

本次开发价值：**外部资产"壳侧透传"被验证为已实现且真实工作**（消除了长期挂着的 D8 待办 1 盲区），消费层事件模型补全到"引擎层可消费"（engine.agent_thought）。主要过程教训集中在两点：①跨项目/跨文件事实必须以源码取证为准（壳 wire 形态、事件通道语义），②审查建议落地必须重跑验证（第一次 turn-step 修复没跑 check 就信了审查结论）。两处都已在坑记录分流。
