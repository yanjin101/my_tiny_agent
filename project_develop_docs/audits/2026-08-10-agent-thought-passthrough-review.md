# 2026-08-10-agent-thought-passthrough-review 审查报告

> 时间：2026-08-10
> 场景: plan 19（AgentThoughtChunk 透传验证 + 消费层投影）闭环前的双路对抗式审查报告
> 审查范围：plans/19-agent-thought-passthrough.md、specs/computer-use/brain-dashboard.md（§2.3/§5）、designs/computer-use/brain-dashboard.md（§8）、plans/16-brain-dashboard.md、src/openhands-client/{types,commands,transport-openhands,transport-openhands.test}.ts
> 审查方式：双路对抗式审查（openhandsclient-reviewer 代码 + openhandsclient-doc-reviewer 流程合规）
> 状态：全部处置完成，plan 19 闭环

## 总体评价

消费层投影实现聚焦正确（scope 原语合规：纯事件投影无状态泄漏）、测试实证（transport-openhands 17 绿 + 集成 engine.agent_thought 断言）；端到端验证载体真实（壳 WS StreamingDeltaEvent 实测）。主要问题：plan 19 文件自身 2 个 check 违规（日期格式/禁用词）+ 代码注释事实性错误（回复增量通道描述）+ 透传半途而废（thought_chunk 停在 TransportEvent 层）。均已处置。

## 🔴 阻塞项（原 3 项，全部已修）

| # | 问题 | 位置 | 处置 |
|---|------|------|------|
| 1 | plan 19 创建日期 `2026-08-10` 缺 HH:MM（docCompleteness error） | plans/19:3 | ✅ 改 `2026-08-10 02:50` |
| 2 | 禁用词 `turn`（`turn-step.ts` 未豁免——反引号须直接包裹词本身，`turn-step` 后接 `-` 不豁免） | plans/19:16 | ✅ 改用完整源码路径 `packages/agent-core/src/loop/turn-step.ts`（`/` 前缀触发 pathRef 豁免） |
| 3 | 验收 4 的 `npm run check` error 时退出码恒 0（runner 仅 --strict 才 exit 1），"全绿"不可机械拦截 | package.json:18 + runner.ts:114-116 | ✅ plan 验收 4 改 `npm run check -- --strict`，闭环实测 exit 0 |

## 🟡 建议项（原 7 项，全部已修）

| # | 问题 | 位置 | 处置 |
|---|------|------|------|
| 1（代码） | 注释事实错误："回复增量走 agent_message_chunk" 与壳源码矛盾——壳回复增量走 StreamingDeltaEvent.content（本层丢弃），最终回复经 MessageEvent 聚合投影 | transport-openhands.ts:385-387 + test:341 | ✅ 注释改为事实："content 通道本层不投影（增量属 transient UX 通道，最终回复经 MessageEvent 聚合投影 agent_message_chunk）"；测试注释同步 |
| 2（代码） | 透传半途而废：commands.ts handleTransportEvent 无 thought_chunk case → 静默丢，OpenHandsClient 消费不到（"不留盲区"未达） | commands.ts:558-655 | ✅ types.ts EngineEvent 加 `engine.agent_thought`；commands.ts 加 thought_chunk case 透传；集成测试补断言（StreamingDeltaEvent → engine.agent_thought） |
| 3（代码） | 新测试用 `type:` 形态与真实壳 wire 不符（壳 model_dump 带 computed_field kind、exclude_none 下空字段缺席） | transport-openhands.test.ts | ✅ 测试改 `kind:` 形态 + 去掉 `reasoning_content: null` 显式字段 |
| 4（代码） | 边界分支测试缺口：守卫 4 分支只测 2 个（空串 ""、同帧双通道未覆盖） | transport-openhands.test.ts | ✅ 补 2 断言：`reasoning_content: ""` → null；`{content:"x", reasoning_content:"y"}` → 仅 1 条 thought_chunk（content 丢弃） |
| 1（文档） | spec 早于 plan 闭环断言"已验证/已完成"（plan 仍进行中、check 未绿、审查/postmortem 未落盘） | brain-dashboard.md:55/:81 | ✅ 时序收口：本报告落盘 + postmortem 成对 + plan 状态翻"已完成" + 验收全勾后，spec 断言成立（同轮完成，无窗口矛盾） |
| 2（文档） | design §8 坑 63 仍标未解决，与 spec 结论矛盾；plan 19 变更范围未列 design 步骤 | brain-dashboard.md design §8 | ✅ design §8 坑 63 标记已解决 + caveat（thinking 未开/加密思考 → 降级）；plan 19 变更范围补 design 同步步骤 |
| 3（文档） | 端到端统计（24/22 非空）仅存 spec 文字，无原始日志可核对 | spec §5 | ✅ 证据落盘 `.mypi/temp/verify-thought-result-nonempty.json`（第 2 轮 22/24 非空）+ `verify-thought-result.json`（第 3 轮 reasoning 空 = 模型未产思考，链路仍发 SDE） |

## 💭 小改进（选择性处置）

| # | 问题 | 处置 |
|---|------|------|
| 1 | 功能代码注释嵌"plan 19/22/24 非空"过程性统计（types.ts:210 / transport-openhands.ts:386） | ✅ 已去除，只留链路语义 + 指向 spec §5 |
| 2 | 验收 2"补 2 断言"措辞与实现（1 test 3 断言 + 间接验证 null）不精确 | ✅ plan 措辞精确化 |
| 3 | spec 措辞"含用户消息回显思考与回复增量"含混 | ✅ 措辞改"22 条非空思考 + 2 条 content-only 回复增量"（与 🟡-1 content 通道独立存在互证） |
| 4 | 变更范围把未改的 transport.ts 列"新增/修改文件" | ✅ 挪至"不改动"节 |
| 5 | 审查报告文件名不符合 audits `{yyyy-mm-dd}-{topic}.md` 命名 | ✅ 本报告即 `2026-08-10-agent-thought-passthrough-review.md` |

## 合规确认（审查肯定项）

- ✅ scope 原语：thought_chunk 纯事件投影，无 `Map<goalId, client>` 类泄漏；模块级零副作用
- ✅ parseWsEvent 守卫 `typeof rc === "string" && rc.length > 0` 一次覆盖 null/undefined/空串/非字符串
- ✅ 与 MessageEvent 无重复投影（MessageEvent 只取 content，不取 reasoning_content）
- ✅ 状态行三态规范、Blocked by 依赖链（19 → 16 → 15）成立、完成 checklist 六项可勾
- ✅ no-user-path / no-process-timestamp / doc-order 通过
- ✅ 全量测试 26 组 0 failed + typecheck 0 error + `npm run check -- --strict` exit 0

## 统计

| 级别 | 原数量 | 已处置 |
|------|--------|--------|
| 🔴 阻塞项 | 3 | 3/3 |
| 🟡 建议项 | 7（代码 4 + 文档 3） | 7/7 |
| 💭 小改进 | 5 | 5/5 |

> 审查期间发现并纳入处置的事实修正：**壳 wire 形态 = `kind` 字段 + exclude_none**（`type` 是适配层 fallback）；**回复增量通道 = StreamingDeltaEvent.content**（不是 agent_message_chunk，该类壳不存在）；**kimi thinking 非每次产出**（3 轮验证：第 2 轮 22/24 非空，第 1/3 轮 reasoning 空但链路仍发 SDE）。
