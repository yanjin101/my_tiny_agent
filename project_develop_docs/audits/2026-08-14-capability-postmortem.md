# Postmortem：capability 模块（plan 44）开发复盘

> 创建日期: 2026-08-14 02:45
> 场景: plan 44 capability 模块（cordis 插件化 + agent-gateway 迁移 + workflow 委派改造）开发完成后的阶段性复盘——过程合规、审查根因、决策同步、坑预防分流。

## 过程概览

| 阶段 | 产出 | 备注 |
|------|------|------|
| 方向对齐 | 3 轮讨论 + 3 次 AskUserQuestion | AI-native 范式 → cordis 引入 → 架构重对齐（agent-gateway 迁入 capability） |
| 调研 | align.md + cordis-tutorial + cordis 规模 + npm 验证 | 框架 2693 行 / npm v4.0.1 / 依赖 2 个——工作量可控 |
| Spec/Design/Plan | spec 决策表 6 条 + design 迁移映射 + plan 44 六步 | 归档 cordis-host 旧方案 |
| Implement | 委托 coder（agent-158） | 迁移 + 服务 + 模板 + workflow 改造，测试全绿 |
| Review | 对抗式审查（agent-159） | 无 🔴，4 🟡，8 💭 |
| Fix | 主 agent 文档修复 + 委托 coder（agent-160） | 🟡1-3-4 + 💭1-2 主 agent；🟡2 测试串行 |
| Verify | 全量 verify | 25/25 check + capability 21 + workflow 38 全绿 |

## 审查根因（为什么审查发现了 🟡）

1. **workflow spec 未同步（🟡1）**：plan 44 推翻了 workflow 的委派通道决策，但只改了 workflow 的**代码**（executor/judge-engine）和 README/agent.md，**spec 是活动规范文档却零同步**。根因：**决策推翻只登记在 capability spec，未回写被推翻方的活动规范**——"改动需先经讨论推翻决策"做了前半（讨论+登记），漏了后半（被推翻方文档同步）。
2. **测试串行违规（🟡2）**：capability 是新模块测试，coder 没照 workflow.test.ts 的串行模式写（用了 Promise.all）。根因：**测试串行纪律在 develop.md（workflow 声明）里，新模块 coder 没读到这份声明**——纪律散在 workflow 声明而非模块 agent.md/check，覆盖面不足。
3. **文档同步漏网（🟡3/🟡4）**：develop.md 描述 + workflow devlog 断档——同样根因：**只改了代码涉及的文档，没全量 grep 相关文档的旧表述**。

## 决策同步确认

- spec 决策表 6 条全部落地（审查逐条验证无偏离）
- 决策推翻链完整：capability spec 登记新决策 + workflow spec 头部标注被推翻 + workflow devlog 决策标注 + plan 42 剩余项转移标注

## 坑预防分流

| 坑 | 预防 | 分流去向 |
|----|------|---------|
| 决策推翻未同步被推翻方活动规范（workflow spec） | 决策推翻后 grep 被推翻方全部活动文档同步（不只代码） | 📖 本 postmortem（过程纪律） |
| 新模块测试串行纪律覆盖面不足（纪律在 workflow 声明不在模块 agent.md） | 测试串行纪律写入模块 agent.md 开发纪律（reviewer 已知坑已含） | 📖 reviewer + 本 postmortem |
| 迁移后文档残留旧模块名 | 迁移动作后全仓 grep 旧名（含 .md） | 📖 本 postmortem |
| cordis fiber 启动异步（ctx.plugin 后服务未就绪） | apply 返回 fiber 可 await；模块级惰性 ctx promise | 📖 capability devlog 坑表 |

## 里程碑

- 2026-08-14：方向对齐（3 轮）+ 调研 + spec/design/plan 44 + 归档 cordis-host 旧方案
- 2026-08-14：实现完成（coder agent-158：迁移 + 服务 + 模板 + workflow 改造）
- 2026-08-14：对抗式审查（agent-159，无 🔴）→ 修复（主 agent 文档 + coder agent-160 测试串行）→ verify 全绿

## 遗留/未决

- 💭 8 项追踪（spec 待办 / types 接口双轨 / 实例推进 / plan 偏差 / ctx 双单例 / judge TIMEOUT 边界）
- agent-core 后端 provider（runtime/ 的 DelegationProvider seam 预留，后续可插拔）
- 插件生态扩展（hmr/logger 等周边插件，后续按需）
- 其他存量模块 cordis 化（本 plan 只做 capability，后续按需）

## 复盘结论

**过程合规性高**：三委托（实现/审查/修复）按流程、verify 门控严格、🔴 为零、🟡 全处置、决策推翻链完整。**一个过程弱点**：决策推翻只同步了代码和部分文档，**被推翻方的活动规范（workflow spec）漏同步**——审查 🔴 级别风险（新 agent 被误导委派通道），本 postmortem 登记"决策推翻后 grep 被推翻方全部活动文档"预防。
