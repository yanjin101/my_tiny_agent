# Review: 11-self-discipline 对抗式审查报告（guardrail LLM 布局保护审批）

> 时间：2026-08-09
> 场景: self-discipline 布局保护审批实施完成后后台对抗式审查（new 实例双 agent：agent-29 代码/spec + agent-30 文档/流程）的发现与处置落盘——SKILL「对抗式审查」要求审查结论写入审查报告（audits/）

## 审查阵容

- **agent-29**（代码/spec 对照，new 实例，读 `openhandsclient-reviewer.md` + self-discipline spec）：guardrail.ts + approval.ts + 测试逐条对照 spec 决策表 + ToolShield 模式移植
- **agent-30**（文档/流程，new 实例，读 develop-workflow skill）：三件套一致性 + plan ticket + README 同步 + 坑分流

**实例选择**：两 agent 均 new（不 resume）——沿用"审查一律新实例"拍板。

## 核心发现与处置

### 🔴 阻塞

无（两个审查均无 🔴）。

### 🟡 代码审查（agent-29）

**无 🟡**——spec 决策表 5 行 + ToolShield 移植三件套全部落实，19+8 测试实测全绿，decide async 破坏面干净。

### 🟡 文档审查（agent-30，4 项，全部已处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | plan 状态行引用不存在的审查报告（引用先于落盘） | 本报告落盘 + 状态行引用对齐 |
| 2 | approval.ts:5 新引入 no-process-timestamp warning（2026-08-09 日期，agent-28 加 guardrail 接入注释时引入） | 删日期保留内容（guardrail 判定注释） |
| 3 | plan 变更范围漏列 openhands-client.test.ts（decide async 化破坏面） | plan 改动段补列 openhands-client.test.ts + decide async 化说明 |
| 4 | approval.ts:2 参考源特征词残留（`openhand_service/approval.ts`） | **判定非违规**——项目内所有 openhands-client 文件同款参考源标注（commands/events/fact-log/index 等），保留 |

### 💭 建议（代码审查 3 项，已处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | riskProvider 抛错 → decide 透传，spec 未定义该行为 | spec 决策表补"riskProvider 抛错 → decide 透传由消费方兜底（不静默放行）" |
| 2 | spec 接口注释"默认经 env GUARDRAIL_MODEL 构造" vs 实现纯注入不读 env | spec 措辞对齐"由消费方用 env GUARDRAIL_MODEL 构造后注入，本文件不读 env" |
| 3 | escalateReasons 优先于 guardrail 判定的优先级未登记 | spec 决策表补裁决顺序（白名单 → escalateReasons → riskProvider → reject） |

## 合规确认（做得对的，实测证据）

- **spec 决策表 5 行全落实**：审批者 = guardrail LLM（独立注入器，无主 agent 审批路径）/ LOW 放行 + MEDIUM/HIGH/UNKNOWN escalate / safety_experiences 可注入 / 不 fork SDK（零 import 纯自研）
- **ToolShield 模式移植三件套**：actor/judge 分离 ✅ / 结构化渲染 + 历史窗口（防多步攻击）✅ / parseRisk 防注入三层（剥离 untrusted span + 多标签歧义→UNKNOWN + MULTILINE 独立成行）✅
- **decide async 化破坏面干净**：grep 全库 decide 调用仅测试 8+5 处全 await；生产代码无其他调用方；不传 riskProvider 行为与同步版逐字节一致
- **已知坑 5 条全预防**：防注入两件套 / actor-judge 分离 / UNKNOWN 保守（llm 抛错/未配置/无标签三路→UNKNOWN）/ g flag lastIndex 泄漏（remnant regex 去 g + 实测）/ 盘符误报规避（`[ \t]` 替代 `\s`）
- **历史记录时机正确**：渲染 prior history 后再记录当前动作（guardrail 审历史序列，当前动作不进自身历史）
- **实测**：guardrail 19 + approval 8 测试全绿 / typecheck 零错 / check 24 项 0 错 / npm test exit=0

## 结论

- **可验收**：无 🔴 无 🟡（代码）；文档 4 🟡 全处置（其中 1 项判定非违规保留）
- guardrail.ts 是干净的独立审批器：零依赖（无 import）、防注入完整、decide 接入不破坏既有逻辑
- **遗留（spec 待办，非本模块缺陷）**：真实 LLM 接入（env GUARDRAIL_MODEL 构造）+ ACP request_permission 端到端触发验证——消费方接入时做
- **提交清单**：guardrail.ts + guardrail.test.ts + approval.ts（async 化 + 接入）+ approval.test.ts + openhands-client.test.ts（await）+ run-all + README + 三件套 + reviewer + designs 索引 + 本报告
