# Postmortem：agent-gateway（plan 42）开发复盘

> 创建日期: 2026-08-14 00:25
> 场景: plan 42 agent-gateway（本地委派网关）开发完成后的阶段性复盘——过程合规、审查根因、决策同步、坑预防分流（retrospective skill：阶段完成后的复盘 → postmortem + 预防分流）。

## 过程概览

| 阶段 | 耗时 | 产出 |
|------|------|------|
| 方案对齐 | 3 轮讨论 + 3 次 AskUserQuestion | 方向修正（先封装层后重构）+ 三项拍板（声明式/CLI/独立进程）+ 命名/载体参考 dsh |
| Orient | 1 次 | 实例文件 + 委托决策（新模块必须委托） |
| Spec | 1 稿 | spec 决策表 7 条（全部用户拍板引用）+ 决策过程表 7 行 |
| Design | 1 稿 + 2 处修正 | types.ts 完整定义 + 架构/时序 mermaid + 探针实测命令形态 |
| Plan | 1 稿 | plan 42，5 步，验收标准 7 条 |
| Implement | 委托 coder（agent-151） | 12 文件 + 23 测试全绿 + 真实冒烟闭环 |
| Review | 对抗式审查（agent-153） | 无 🔴，3 🟡，10 💭——🟡1-2 主 agent 修，🟡3+💭1 委托 coder 修 |
| Verify | 3 轮全量 | 25/25 check + 53 组测试 + 解耦/存储断言全绿 |

## 审查根因（为什么审查发现了这些问题）

1. **devlog 未销账（🟡1）**：coder 交付后 devlog 由 coder 建议、主 agent 落盘——但落盘时未对照"实现实际完成状态"销账，导致过程记忆滞后。根因：**主 agent 落盘 devlog 时只看 coder 报告，没对照文件系统实际状态**。
2. **moduleBoundaries 空过（🟡2）**：文档声称"🔒 check 强制"但配置没登记——根因：**写文档时凭 agent.md 纪律假设了 check 已覆盖，没查 check.config.json 实际规则**（"加新规则先问能不能进 check"原则被空喊）。
3. **run 错误路径丢 sessionDir（🟡3）**：spec 结论契约写了 sessionDir，但实现只返回 err(code,message)——根因：**coder 实现时 spec 结论契约与 CLI Harness err() 契约衔接处的"失败也带 sessionDir"细节没被 spec 显式写清楚**（spec 接口定义只给了成功形态）。

## 决策同步确认

- spec 决策表 7 条全部落地（声明式组合 / CLI 本地一次性 / 独立进程 / 先 kimi 后 agent-core / 命名 / 载体零转换 / 后端顺序）——审查逐条验证无偏离
- 实现中发现的新事实（kimi 参数顺序、无 --cwd）已回流 spec/design/plan/README/agent.md/devlog 五处

## 坑预防分流

| 坑 | 预防 | 分流去向 |
|----|------|---------|
| kimi 参数顺序（--agent-file 在 -p 前） | agent.md 纪律 #2 + README 关键实现事实节 | 📖 agent.md（高频热路径） |
| kimi 无 --cwd 参数 | 同上 + reviewer 已知坑 | 📖 agent.md |
| SIGKILL 兜底顺序（先 finish 再 arm） | 代码注释 + reviewer 已知坑 | 📖 reviewer（低频代码细节） |
| 事件循环排空（mainTimer 不 unref） | 代码注释 + reviewer 已知坑 | 📖 reviewer |
| devlog 落盘滞后（不看实际状态） | 主 agent 落盘 devlog 前查 git diff + 文件系统核对 | 📖 本 postmortem（过程纪律，回顾用） |
| 文档声称 🔒 但配置没登记 | 写"check 强制"前查 check.config.json 实际规则 | 📖 本 postmortem |

## 里程碑

- 2026-08-13：方案对齐（3 轮讨论）+ spec/design/plan 42 + 术语表登记 + 探针验证链路
- 2026-08-13：实现完成（coder agent-151，23 测试全绿 + 真实冒烟 `链路OK`）
- 2026-08-14：对抗式审查（agent-153，无 🔴）+ 🟡3/💭1 修复（coder agent-154，24 测试全绿）+ verify 全绿

## 遗留/未决

- agent-core 后端 provider（后续阶段，DelegationProvider 接口已预留）
- workflow 重构（基于 capability 体系，spec/design/plan 42 铺路完成）——研究报告 `research/2026-08-14-0009-deepseek-harness-workflow.md` 已落盘
- 审查 💭2-8（死代码分支/格式归一/虚接 list/并发测试/兜底码登记/shell 元字符/全局 session 累积）——📖 追踪，见审查报告

## 复盘结论

**过程合规性高**：spec 用户拍板引用完整、委托决策正确执行（coder 实现 + explore 审查 + coder 修复三委托）、verify 门控严格、审查建议全部处置。**一个过程弱点**：devlog 落盘滞后（主 agent 凭 coder 报告落盘没对照实际状态）——已在本 postmortem 登记预防。
