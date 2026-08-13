# plan 50 postmortem（verifier capability 声明 + {instance_file} 变量）

> 创建日期: 2026-08-14 13:10
> 场景: plan 50 复盘——开发过程合规、审查报错根因、决策同步、坑预防分流（先审查后复盘，与 `audits/2026-08-14-verifier-capability-review.md` 成对）。
> 关联 plan: `project_develop_docs/plans/50-verifier-capability-and-instance-file.md`

## 过程复盘

| 维度 | 结果 |
|------|------|
| 流程 | 主线任务 ② 启动 → 实例文件 → spec（3 决策 AskUserQuestion 拍板）→ design（mermaid 全通过）→ plan 50 认领 → 委托 coder（agent-178）→ 主 agent 验收（git diff + 生产入口 slug 验证）→ 对抗式审查（agent-179 零 🔴）→ 🟡 处置（用户拍板 🟡-1 + coder agent-180 + 主 agent 🟡-2/3/💭-7）→ 本 postmortem |
| 过程合规 | verify 1 处 error 修正（executor 注释硬编码路径被 no-user-path 拦截——主 agent 修）；其余无违规；plan 唯一进行中；coder 未碰 .md（声明数据 verifier.md/develop.md 例外） |
| 关键决策 | 全部用户拍板（AskUserQuestion 3 决策 + 🟡-1 单步只查执行步）；实现裁决（绑定错误码复用 INVALID_DECLARATION / 替换点范围）经 devlog 登记 + 审查确认 |

## 审查报错根因（3 🟡）

1. **🟡-1 全声明绑定检查与单步门禁冲突**（code）：assertVariablesBound 遍历全部步骤——plan 50 决策"全声明早报错"的 rationale 只对连锁模式成立，单步模式（plan 49 后才有）未覆盖此交互。根因 = 新功能（变量绑定检查）没考虑与既有功能（单步门禁）的组合语义。
2. **🟡-2 spec 示例残留硬编码**（doc）：spec 接口定义示例还是 `file: {slug}.md` 旧形态，与 plan 50 消除的硬编码矛盾。根因 = 改判据实现/声明时没同步 spec 示例（文档三件套一致性遗漏示例节）。
3. **🟡-3 capability/agent.md 漏 verifier 落点**（doc）：plan Step 5 明确列了 capability/agent.md，但收尾时漏改——子 agent 进模块不知道有 verifier profile。根因 = 文档同步清单执行不彻底（列了没做）。

## 坑预防分流

| 坑 | 预防 | 分流 |
|----|------|------|
| 新功能与既有功能组合语义冲突（绑定检查 × 单步门禁） | 新检查/断言类功能要考虑与已有执行模式（连锁/单步/--step）的每种组合 | 📖 本 devlog + 🔒 测试（单步/连锁两模式用例） |
| 改判据实现不同步 spec 示例（示例残留旧形态） | 改判据/声明时 grep spec 接口定义全部示例同步（不只正文） | 📖 verify.md 检查时机五连 |
| 文档同步清单列了没做（capability/agent.md 漏改） | 文档同步 Step 逐文件核对（git status 对比 plan 变更范围），不靠记忆 | 📖 verify.md 检查时机五连 |
| win32 join 不重置绝对路径（{instance_file} 绝对路径假阴性） | --instance 用项目内相对路径约定（跨盘局限登记，彻底解需 judge-engine 支持绝对路径） | 📖 README 约定 + devlog |

## 决策同步

- plan 50 三决策已登记（capability spec §功能范围 7 + workflow spec §功能范围 14）
- 审查处置决策 1 条已回流：单步模式绑定检查只查执行步（用户拍板 A）——README/agent.md/devlog 已同步

## 待办

- [ ] 跨盘绝对路径 --instance + file 判据假阴性（judge-engine 绝对路径支持——超本任务边界，后续按需）
- [ ] 下一个主线方向（强制 workflow 已闭环，可考虑真实用 workflow 走一个开发任务验证全链路）
