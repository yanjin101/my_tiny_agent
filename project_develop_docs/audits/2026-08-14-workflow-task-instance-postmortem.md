# plan 45 postmortem（workflow 委派注入任务实例上下文）

> 创建日期: 2026-08-14 04:10
> 场景: plan 45 复盘——开发过程合规、审查报错根因、决策同步、坑预防分流（先审查后复盘，与 `audits/2026-08-14-workflow-task-instance-review.md` 成对）。
> 关联 plan: `project_develop_docs/plans/45-workflow-task-instance-injection.md`

## 过程复盘

| 维度 | 结果 |
|------|------|
| 流程 | 实例文件 → spec（3 决策 AskUserQuestion 拍板）→ design（mermaid 2/2 通过）→ plan 45 认领 → 委托 coder（agent-162）→ 主 agent 验收（git diff + verify 全绿）→ 对抗式审查（agent-163 无 🔴）→ 🟡 处置（coder agent-164 + 主 agent）→ 本 postmortem |
| 过程合规 | 无违规——plan 唯一进行中、coder 未碰 .md、测试串行、错误码规范、文档三件套一致 |
| 关键决策 | 全部用户拍板（AskUserQuestion 3 决策）+ 研究取证（dsh agent-161）驱动——无主 agent 自行拍板 |

## 审查报错根因（4 🟡）

1. **🟡-1 judge 委派 task 未注入**（code）：主委派用 `taskWithContext`，judge 委派漏改——同一步两条委派路径，只改了主路径。根因 = 双路径同步改动易漏，无测试覆盖 judge 注入路径。
2. **🟡-2 边界声明失实**（doc）：agent.md/executor 注释写"模块边界 check 强制"，但 check.config.json 无 workflow 规则 + checker 粒度是模块级。根因 = 文档声明未对照 check 实际能力（声明了不存在护栏，违反"可机检优先"）。
3. **🟡-3 inputs 引号不剥**（code）：parseInputsList 新实现未对齐同文件 parseScalar 的剥引号先例。根因 = 新解析器没对照已有解析器语义。
4. **🟡-4 文档三件套不一致**（doc）：spec 示例硬编码 plan 路径（恰是分工约定排除的反模式）。根因 = 实现时按"避免硬编码"裁决落地，但 spec/plan 字面未同步（coder 不能碰 .md，分工决策只在 devlog 登记）。

## 坑预防分流

| 坑 | 预防 | 分流 |
|----|------|------|
| 同一步双委派路径（主/judge）同步改遗漏 | 改委派 task 构造时 grep 全部 buildJudgeTask/buildTaskContext 调用点（verify.md 检查时机五连） | 📖 agent.md 热路径 + 本 devlog |
| 文档声称"check 强制"但 check 实际拦不了 | 写"check 强制"前先核对 check.config.json 规则 + checker 粒度（能拦才标 🔒） | 📖 design.md 写作纪律（文档声明必须可机检核对） |
| 新解析器不剥引号（未对照既有解析器） | 新解析逻辑先 grep 同文件/同模块既有解析器实现对照语义 | 📖 本 devlog |
| 文档三件套（spec/plan/实现）分工不一致 | 实现裁决偏离 spec/plan 字面时，主 agent 收尾必须同步 spec/plan 字面（不只 devlog 登记） | 📖 verify.md 检查时机五连（改动后全量同步检查） |

## 决策同步

- 本次无新决策（3 决策均 AskUserQuestion 拍板，登记 spec §核心决策 7-9）
- 实现裁决 1 条已回流：**inputs=通用稳定声明、instance=任务实例上下文**（不硬编码 plan 编号）——已同步 spec 接口定义"分工约定"节 + devlog

## 待办

- [ ] 💭-6（instance 大小/编码防御）后续按需
- [ ] 💭-7（outputContract 浅检查与 judge-engine 契约对齐）后续 judge-engine 演进时收紧
