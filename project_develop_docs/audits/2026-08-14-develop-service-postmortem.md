# plan 46 postmortem（develop-service 开发流程 cordis 服务插件）

> 创建日期: 2026-08-14 06:00
> 场景: plan 46 复盘——开发过程合规、审查报错根因、决策同步、坑预防分流（先审查后复盘，与 `audits/2026-08-14-develop-service-review.md` 成对）。
> 关联 plan: `project_develop_docs/plans/46-develop-service-cordis-plugin.md`

## 过程复盘

| 维度 | 结果 |
|------|------|
| 流程 | 实例文件 → spec（3 决策 AskUserQuestion 拍板）→ design（mermaid 2/2）→ plan 46 认领 → agent.md 任务书 → 委托 coder（agent-165）→ 主 agent 验收（git diff + verify）→ 对抗式审查（agent-166 零 🔴）→ 🟡 处置（主 agent 🟡-1 + coder agent-167 🟡-2/💭-1）→ 本 postmortem |
| 过程合规 | 无违规——plan 唯一进行中、coder 未碰 .md、测试串行、错误码规范、文档三件套一致（含 verify 2 处 error 修正：AGENTS 树 ERR_ 前缀写法被 doc-reference-freshness 拦截） |
| 关键决策 | 全部用户拍板（AskUserQuestion 3 决策）+ design 复用 executor 红线（plan 44 死代码教训）——无主 agent 自行拍板 |

## 审查报错根因（2 🟡）

1. **🟡-1 spec 接口定义落后**（doc）：design 回填了 workflowDir（devlog 坑 1），但 spec 没同步——spec 是决策单一事实源，按 spec 开发的人不知道 workflowDir/测试注入 seam。根因 = 实现偏离设计时只回填 design 不回填 spec（"单一事实源"纪律没延伸到 spec）。
2. **🟡-2 normalizeDevelopCode 无兜底**（code）：default 原样返回，已登记的 DELEGATION_FAILED 未来抛出会泄漏。根因 = 归一化函数写全了已知映射，但没加前缀兜底（防御性缺口——契约承诺"对外零变化"但实现没兜住未来码）。

## 坑预防分流

| 坑 | 预防 | 分流 |
|----|------|------|
| 实现偏离设计只回填 design 不回填 spec（spec 单一事实源断裂） | 实现偏离 design 时，design + spec 两处同步回填（spec 是决策单一事实源，design 是终态——都不能留过时） | 📖 verify.md 检查时机五连（改动后全量同步检查）+ 本 devlog |
| 归一化函数 default 无前缀兜底（未来码泄漏命令面） | 归一化/映射函数 default 分支加前缀兜底（未映射的同类码一律归通用错误码） | 📖 本 devlog |
| AGENTS 树写 ERR_XXX_* 触发 doc-reference-freshness 诊断码检查 | AGENTS 树错误码写法用"前缀 + 后缀"描述（如"错误码统一 DEVELOP 前缀"）——不写 ERR_DEVELOP_* 全大写带下划线形式 | 📖 本 devlog |

## 决策同步

- 本次无新决策（3 决策均 AskUserQuestion 拍板，登记 spec §核心决策）
- 实现裁决 2 条已回流：① DevelopRunOptions 补 workflowDir（CLI 测试注入必需）② 服务层错误码经 normalizeDevelopCode 归一化为 ERR_WORKFLOW_*（命令面契约）——均已回填 design + spec（🟡-1 处置）

## 待办

- [ ] 💭-2（CLI 装配的 CapabilitiesService 名义装配——executor 默认路径自装配另一实例）将来改 executor 默认路径时注意
- [ ] 💭-3（测试 4 evaluate 透传断言间接）后续如需收紧补调用计数断言
- [ ] agent-core provider 接入（runtime/ 的 DelegationProvider seam——本期仍 kimi）
