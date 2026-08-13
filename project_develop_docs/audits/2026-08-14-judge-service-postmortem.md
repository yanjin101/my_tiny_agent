# plan 47 postmortem（judge-service 验证裁决 cordis 服务插件）

> 创建日期: 2026-08-14 08:10
> 场景: plan 47 复盘——开发过程合规、审查报错根因、决策同步、坑预防分流（先审查后复盘，与 `audits/2026-08-14-judge-service-review.md` 成对）。
> 关联 plan: `project_develop_docs/plans/47-judge-service-cordis-plugin.md`

## 过程复盘

| 维度 | 结果 |
|------|------|
| 流程 | 实例文件 → spec（3 决策 AskUserQuestion 拍板）→ design（mermaid 2/2）→ plan 47 认领 → agent.md 任务书 → 委托 coder（agent-168）→ 主 agent 验收（git diff + verify）→ 对抗式审查（agent-169 零 🔴）→ 🟡 处置（coder agent-170 🟡-1 + 主 agent 🟡-2）→ 本 postmortem |
| 过程合规 | 无违规——plan 唯一进行中、coder 未碰 .md、测试串行、错误码规范、文档三件套一致 |
| 关键决策 | 全部用户拍板（AskUserQuestion 3 决策）+ 复用 parseJudgeVerdict 红线（plan 44 死代码教训）——无主 agent 自行拍板 |

## 审查报错根因（2 🟡）

1. **🟡-1 executor 注入 seam 无测试覆盖**（test）：plan Step 4 加了 `WorkflowExecutorOptions.judgeService` 透传点，但测试只覆盖 judge-engine 层注入（judge-service.test.ts:250），executor 透传层零覆盖。根因 = 注入 seam 分两层（executor 透传 + judge-engine 消费），测试只覆盖了消费层没覆盖透传层——"改了没人知道会坏"的路径。
2. **🟡-2 DELEGATION_FAILED 无抛出点未记录**（doc）：错误码定义但委派失败走 fail 裁决非 throw，码零引用且 devlog 未记。根因 = 错误码表按"完整语义"登记（含未来码），但"当前无抛出点"的决策没同步到 devlog——码的存在暗示会 throw，与实现矛盾。

## 坑预防分流

| 坑 | 预防 | 分流 |
|----|------|------|
| 注入 seam 分多层（透传层 + 消费层）只测消费层（透传断裂测不出） | 注入 seam 每层都要有测试——透传层用 executeWorkflow({seam: 替身}) 断言替身被调 + 结果进产物；消费层用 evaluate/直接调用断言 | 📖 本 devlog |
| 错误码按完整语义登记但无抛出点（码暗示会 throw 与实现矛盾） | 无抛出点的错误码必须在 devlog 记"已登记但当前无运行时抛出点——留作未来扩展"（对齐 develop-service 惯例） | 📖 本 devlog |

## 决策同步

- 本次无新决策（3 决策均 AskUserQuestion 拍板，登记 spec §核心决策）
- 实现裁决 2 条已回流：① judge 分支收敛 = `opts.judgeService ?? resolveJudgeService()`（注入 seam 优先，默认惰性 ctx 装配放 judge-engine 自身）② 依赖方向注豁免（workflow → judge-service 是拍板装配链）——均已回填 design + module-boundaries 红线措辞 + devlog

## 待办

- [ ] 💭-1（3 套 CapabilitiesService 并存 + judge-engine ctx 死装配）将来 capability 引入有状态时改同 ctx 消费
- [ ] 💭-2（裁决缺 ok 字段路径测试）后续按需
- [ ] verifier capability 声明是否创建（声明属能力面，后续按需）
- [ ] agent-core provider 接入（runtime/ 的 DelegationProvider seam——本期仍 kimi）
