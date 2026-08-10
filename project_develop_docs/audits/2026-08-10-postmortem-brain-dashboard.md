# Postmortem: 2026-08-10 观测页收编（plan 16）

> 时间：2026-08-10
> 场景: 观测页收编进本项目（plan 16，D2 推翻）实施 + 对抗式审查处置完成后的阶段复盘——沉淀本次开发过程暴露的问题与预防分流
> 工作流：Spec → Design → Plan → Implement → Review → Verify → Commit（本次完整走了流程，但坑记录分流环节缺失）
> 角色链：主 agent（implementer + verifier）+ 双 agent 对抗式审查（openhandsserve-reviewer + openhandsserve-doc-reviewer）

## 做了什么

1. D2 推翻：观测页宿主从"壳静态目录"改为"本项目 serve 托管 + WS 直连壳"（用户拍板收编，解决"忽略外部资产"反复问题）
2. 观测页 `brain-dashboard.html` 从 openhands-sdk 收编进 `src/openhands-serve/static/`
3. serve 加静态托管 + `/api/sessions` + `/api/sessions/{id}/events` 消费层端点 + transport 补 `sessionEventsSearch`
4. 阶段 3 import 目标登记（agent-server 外部引用是阶段性决策）
5. 对抗式审查处置：2🔴+6🟡 全修（EISDIR 崩溃 / XSS 逃逸 / limit 静默错误 / 路径穿越边界 / spec 三件套同步）

## 自检结果

| 检查项 | 结果 |
|--------|------|
| spec→design→plan 时序 | ✅ 完整（D2 推翻先登记 spec 决策表 → design 同步 → plan 16） |
| 实施后对抗式审查 | ✅ 双 agent new 实例 |
| 决策变更同步 spec | ✅ D2 + 阶段 3 import 双登记 |
| **postmortem（坑记录分流）** | ❌ **缺失**（本次补写）——plan 16 checklist"坑记录分流"勾了但没落 postmortem 文件 |
| verify | ✅ 全绿（serve 11 + transport 16 + check 24/24） |

## 发现的问题

### 根因 1：checklist 走过场复发——"坑记录分流"勾选时没核对是否真实落盘

plan 16 完成 checklist 第 6 项"坑记录分流（postmortem 或 reviewer 已知坑）"——我勾选时只看到"审查报告落盘了"就勾了，但**坑记录分流 ≠ 审查报告**：审查报告是"这次发现了什么"，postmortem 是"下次怎么避免"（预防分流去向）。两者成对（audits/README：审查报告与 postmortem 成对）。刚在 2026-08-10-postmortem-skip-review.md 里写了"下次如何避免 4 条"，其中第 2 条就是"提交前 checklist 逐项核对"——**同一教训当天复发**。

**证据**：plan 16 完成 checklist 全勾 + 状态"已完成"，但 audits/ 下无 2026-08-10 观测页收编的 postmortem；用户追问"对抗式审查之后的复盘有吗"才暴露。

### 根因 2：审查报告的"处置"列把文档工作全写了，掩盖了坑记录缺口

审查报告（agent-47 处置）写了"spec 三件套同步 / plan 状态 / 决策关系行"等文档工作，这些是**审查发现的修复**，不是**复盘**。两者混淆导致"审查做了很多文档工作"的错觉，掩盖了 postmortem 缺失。

### 根因 3（未发生，本次做对了）：对抗式审查在 verify 前执行

本次审查在 verify 前（发现 EISDIR 崩溃等实质问题 → 修复 → 才 verify）——流程顺序对了。这是上轮 12-trace/9aa8926"跳过审查直接提交"的正确版。

## 改进措施（预防分流）

| 坑 | 分流去向 |
|----|---------|
| checklist"坑记录分流"走过场（勾了但没落 postmortem） | 📖 软约束——但可强化：plan 完成 checklist 措辞改"坑记录分流（postmortem 落盘 audits/ 或 reviewer 已知坑更新）——**postmortem 与审查报告成对**"，写清"落盘"要求。**实际分流**：本 postmortem 补写 + 该教训记录在本文件，作为案例留档 |
| 审查报告处置列混淆文档工作与复盘 | 📖 审查报告"处置"列 = 审查发现的修复记录；postmortem = 过程复盘（根因/预防）。audits/README 已定义两者边界，靠自觉区分 |

## 下次如何避免

1. **plan 收尾三步曲缺一不可**：验收全勾 → 审查报告落盘 → **postmortem 落盘（成对）** → 改"已完成"
2. **勾"坑记录分流"前先 ls audits/ 确认文件真实存在**（不是"记得写过"，是"文件在"）
3. 提交前自问：plan 16 这种"流程完整"的开发，最后一步复盘漏了吗？
