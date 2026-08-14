# plan 51 postmortem（judge-engine 判据绝对路径支持）

> 创建日期: 2026-08-14 15:10
> 场景: plan 51 复盘——开发过程合规、审查报错根因、决策同步、坑预防分流（先审查后复盘，与 `audits/2026-08-14-judge-absolute-path-review.md` 成对）。
> 关联 plan: `project_develop_docs/plans/51-judge-absolute-path.md`

## 过程复盘

| 维度 | 结果 |
|------|------|
| 流程 | 主线任务（plan 50 遗留局限）→ 实例文件 → **强制 workflow orient 门禁**（--step orient --instance，self 纯门禁——plan 48/49/50 全链路首次真实应用）→ spec（2 决策 AskUserQuestion）→ **design 门禁**（--step design，cmd check 判据）→ plan 51 认领 → 委托 coder（agent-181）→ 主 agent 验收（git diff + 跨盘生产验证）→ 对抗式审查（agent-182 零 🔴）→ 🟡 处置（agent-183 + 主 agent）→ 本 postmortem |
| 过程合规 | **本任务全程走强制 workflow**（orient/design 门禁真实应用）——plan 48/49/50 机制验证闭环；plan 唯一进行中；coder 未碰 .md；测试串行 |
| 关键决策 | 全部用户拍板（AskUserQuestion 2 决策 + 删除 toJudgePath 确认）；无主 agent 自行拍板 |

## 审查报错根因（2 🟡）

1. **🟡-1 spec 判据表达式未更新**（doc）：§功能范围 15 声明绝对支持，但 §判据表达式节 `file: <相对路径>` 残留旧表述——同文件两处语义矛盾。根因 = 判据语义变更时只更新了功能范围/成功标准，漏了判据表达式节（文档内同主题多处表述同步不彻底——plan 49 审查也踩过同型 🟡-2）。
2. **🟡-2 跨盘测试名实不符**（test）：:1421 用例用 tmpdir（同盘）——旧代码同盘相对化正常也能过，不复现原始跨盘失败。根因 = 测试用了"跨目录"近似"跨盘"，没意识到同盘/跨盘是语义分界（path.relative 跨盘返回绝对路径）。

## 坑预防分流

| 坑 | 预防 | 分流 |
|----|------|------|
| 判据语义变更漏更新判据表达式节（同文件两处矛盾） | 改判据语义时 grep spec 该判据全部出现处（功能范围/成功标准/判据表达式节）同步 | 📖 verify.md 检查时机五连 |
| 测试用近似场景冒充真实场景（跨目录 ≈ 跨盘） | 测试场景命名如实（跨目录≠跨盘）；关键语义分界（如 path.relative 跨盘）补门控单元用例 | 📖 本 devlog + 🔒 win32 门控用例 |
| 变通（toJudgePath）在根因修复后未清理 | 变通是"绕过根因的权宜"——根因修复后 grep 变通名删除（死代码清除纪律） | 📖 本 devlog |

## 决策同步

- plan 51 两决策已登记（spec §核心决策 15：isAbsolute 判定 + 删除 toJudgePath）
- 审查处置：🟡-1 spec 判据表达式更新 + 🟡-2 win32 门控跨盘用例——均已回流

## 待办

- [ ] 无（本任务闭环；plan 50 跨盘局限已彻底关闭）
- [ ] 强制 workflow 已验证真实可用（本任务全程走门禁）——后续开发任务默认用 `workflow run --file develop --step <阶段> --instance <实例文件>`
