# 2026-08-10-postmortem-judge-agent（plan 20 复盘）

> 时间：2026-08-10
> 场景: plan 20（judge agent 落地）闭环后的过程复盘——审查报错根因、决策同步、坑预防分流
> 关联：plan 20-judge-agent（verdict JSON 模板 + 验证消息模板 + judge CLI）
> 审查报告：audits/2026-08-10-judge-agent-review.md（成对）

## 1. 过程回顾

plan 20 目标 = judge agent 从零落地（spec 决策表已定但无实现）：`openhands-cli judge` 命令（spawn/resume judge 会话 → 注入验收标准 + 确定性证据 → JSON verdict）+ verdict/验证消息模板 + 工具面接线。

- 实现：OpenHandsClient 加 sessionOps 会话直通 + judge 命令 + 18 单测 + registry 挂载
- 真实冒烟：大脑"1+1"→ judge 验证 → **verdict pass（3 条事件流证据）**——防作弊生效
- 双路对抗式审查：代码 1🔴+6🟡+7💭 + 文档 3🟡+5💭，全部处置

## 2. 审查报错根因分析（哪些可避免）

| 报错 | 根因 | 能否避免 | 预防分流 |
|------|------|---------|---------|
| **🔴 会话直通未绕过状态机**（judge 事件污染被管会话 Fact/状态） | 声明"不经状态机"但实现复用同一 transport + 无 sessionId 过滤——WS 事件（connectEventsWs 广播全部 handlers）无来源标识，handleTransportEvent 无条件消费 | ✅ 能——设计时自检"直通 = 事件也不进状态机"：App 级 transport 多会话复用时，事件必须有会话归属判据（适配层打标 + 消费方过滤） | 📖 新"会话直通/多会话"能力必须带事件隔离设计（本报告登记；agent.md 纪律候选） |
| 🟡 trace 注入形态与 spec 承诺不符 | 实现取巧"注入路径让 judge 自己 read"，spec/design 承诺 errHits/工具统计分析输出 | ✅ 能——spec 承诺的能力（分析）必须落地，路径注入是降级（可作回退） | 📖 实现与 spec 能力承诺对照检查（实现可裁切但须登记降级理由） |
| 🟡 事件 >8KB 截断后"深查"不可兑现 | 假设事件可注入路径——实际事件在服务端不在磁盘，judge 无工具访问 | ✅ 能——"可自行深查"必须真实可执行（写临时文件）或诚实登记截断损失 | 📖 文档/消息里承诺的能力（深查）必须先验证可行性 |
| 🟡 extractVerdict 首末大括号 ≠ 平衡对象 | 注释写"平衡对象"实现是 indexOf+lastIndexOf（尾随 } 误判） | ✅ 能——注释声明与实现不一致即 bug 前兆；容错解析须处理字符串内括号 | 📖 注释描述算法行为时实现必须一致（可机检：单测覆盖边界） |
| 🟡 "不改 openhands-client 核心"声明与实际 diff 冲突 | 写 plan 时按"复用现有接口"预期，实现时加了 sessionOps 薄封装——声明没跟实现走 | ✅ 能——变更范围是契约，实现偏离必须同步补记（审查 🟡-4 抓出） | 📖 plan 变更范围与实际 diff 闭环对照（审查抓；三件套一致 checklist 项） |
| 💭 轮询不快速失败 / limit 无下限 / 测试 exitCode 静默 | 边界处理凭"够用"省略 | ✅ 能——终态非 finished、参数下限、测试失败模式是低成本健壮性 | 📖 边界健壮性 checklist（终态/参数范围/测试失败传播） |

## 3. 决策同步

- 会话隔离方案：**适配层给判据（事件打 sessionId 标签）、消费方过滤**——与"判定权在消费方"原则一致（非适配层硬判断）
- trace 证据：**mytiny-trace 分析注入优先 + 失败回退绝对路径**（spec 承诺 errHits/工具统计落地）
- verdict 字段完整校验：不做（CLI 只校验枚举，字段判读归消费方主 agent——"CLI 不做语义判定"边界）
- brain finished 校验：不做（触发权在主 agent，spec 决策手动）

## 4. 坑预防分流

| 坑 | 分流去向 |
|----|---------|
| 多会话/直通能力无事件隔离（🔴） | 📖 本报告登记（agent.md 纪律候选：openhands-client 加"多会话事件隔离"条——sessionOps 直通会话事件必须打标过滤） |
| 实现与 spec 能力承诺不符（trace 分析降级） | 📖 本报告 + design 已同步终态（分析优先 + 回退路径） |
| 文档承诺不可兑现（>8KB 深查） | 📖 本报告 + judge.ts 注释已写明临时文件方案 |
| 注释声明 ≠ 实现（平衡对象） | 📖 本报告 + 单测覆盖边界（尾随 }/前置 {） |
| plan 变更范围 ≠ 实际 diff | 📖 三件套一致 checklist 项 + 对抗式审查 🟡-4 抓出 |

## 5. 总结

judge 功能价值：**独立验证 agent 全流程落地并真实跑通**（spawn/resume → 证据注入 → JSON verdict），防作弊（基于事件流证据）经冒烟验证。主要教训：①"直通/绕过状态机"类声明必须有事件隔离设计支撑（本次 🔴 的核心）；② 实现与 spec/design/注释承诺的能力必须一致或显式登记降级——三处 🟡 同源（trace 分析、深查、平衡对象）。均已分流登记。
