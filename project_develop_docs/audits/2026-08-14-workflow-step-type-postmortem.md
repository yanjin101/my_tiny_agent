# plan 48 postmortem（workflow step 类型化 + 2 bug 修复）

> 创建日期: 2026-08-14 10:30
> 场景: plan 48 复盘——开发过程合规、审查报错根因、决策同步、坑预防分流（先审查后复盘，与 `audits/2026-08-14-workflow-step-type-review.md` 成对）。
> 关联 plan: `project_develop_docs/plans/48-workflow-step-type.md`

## 过程复盘

| 维度 | 结果 |
|------|------|
| 流程 | 实例文件 → spec（3 决策 AskUserQuestion 拍板）→ design（mermaid 2/2）→ plan 48 认领 → 委托 coder（agent-171）→ 生产入口验证发现 2 个被测代码 bug（cmd 判据 ENOENT + 超时）→ bug-fix-workflow（agent-172/173 修复 + pit85 落盘）→ 生产入口五步全链路真实跑通 → 对抗式审查（agent-174 零 🔴）→ 🟡 处置（agent-175 + 主 agent）→ 本 postmortem |
| 过程合规 | bug 按 bug-fix-workflow 走（复现→定位→最小修复→回归→防复发），未顺手修；plan 唯一进行中；coder 未碰 .md；测试串行；文档三件套一致 |
| 关键决策 | 全部用户拍板（AskUserQuestion 3 决策）；bug 修复两处均在 bug-fix-workflow 框架内（小修复持续，未升级大改） |

## 审查报错根因（4 🟡）

1. **🟡-1 self judge 断言缺口**（code）：delegate 分支有 assertCapabilityPrereq，self 分支漏——两分支共用判据但断言没共用。根因 = 抽函数时只抽了 delegate 需要的部分，self 分支没意识到 judge: judge: 也依赖能力断言（shape 校验只查 judge 存在不查引用的 capability）。
2. **🟡-2/3/4 文档未同步**（doc）：design 类型块漏 timeoutMs/judgeTimeoutMs；spec 示例 self 带 capability（照抄被拒）；judge-timeout-ms 无用户文档。根因 = bug 修复（超时配置）新增字段只进 types.ts + develop.md，没回流 design/spec/README（"原文落盘"链断裂 + 新语法无文档）。

## 坑预防分流

| 坑 | 预防 | 分流 |
|----|------|------|
| Windows .cmd shim 直连 ENOENT 非 EINVAL（pit85） | spawn 外部命令的模块考虑 hasCmdShimOnPath 式兜底（npm/npx/gh 等 .cmd shim） | 🔒 测试（2 用例）+ 📖 pit85 + 代码注释 |
| cmd 判据固定 60s 超时对长命令不够 | cmd 判据超时可配置（步骤级 judge-timeout-ms > 判据级 > 60s）；长命令声明显式配置 | 🔒 测试（5 用例）+ 📖 spec/README 文档 |
| 双分支共用逻辑只抽一半（delegate 断言漏 self） | 抽公共函数时检查所有调用分支（self/delegate 都要覆盖）；shape 校验与运行时断言职责分清 | 📖 本 devlog |
| 新字段只进代码不进文档（design/spec/README 链断裂） | 新增声明字段（type/judge-timeout-ms）同步回流 design §类型定义 + spec 接口定义 + README（检查时机五连） | 📖 verify.md 检查时机五连 |

## 决策同步

- 本次无新决策（3 决策均 AskUserQuestion 拍板，登记 spec §核心决策 10-12）
- 实现裁决 2 条已回流：① cmd 判据超时配置（步骤级 judge-timeout-ms > 判据级 > 60s）② self 步骤 judge 判据能力断言（assertJudgePrereq 共用）——均已回流 design/spec/README/devlog

## 待办

- [ ] 💭-6（self/delegate 双分支重复）将来改 retry 语义时抽公共 helper
- [ ] 💭-7（self evaluate 后 timedOut 复查）后续按需
- [ ] agent-core provider 接入（runtime/ 的 DelegationProvider seam——本期仍 kimi）
