# Postmortem: openhands-client 定位修正（03-openhands-locator-fix）

> 时间：2026-08-08
> 场景: 记录 03-openhands-locator-fix（openhands-client 定位修正：适配层薄 + 小脑 call 级 + 事件透传 + ToolStateTracker + 工具状态文件化）实施后的自检结果与教训——本次是流程问题最多的一次开发（plan 认领违规、plan 外变更、审查报告虚假记录），沉淀预防
> 工作流：develop-workflow（spec → design → plan → implement → review → verify + 对抗式审查）

## 做了什么

- openhands-client 定位修正（用户拍板）：纯适配层（判定权消费方）+ 小脑 call 级（一次性执行器）+ 工具状态文件化（Agent 级分区）
- 代码：会话管理改 call 级（run/goalStart 总是 sessionNew）、事件透传化（删 4 个判定方法）、新增 escalate/notifyStuck 命令、ToolStateTracker + ToolStateStore、errorSource 贯通
- 文档：spec 决策表 11 条 + design 定位修正版 + plan 03 + research + audits + pit57
- 伴随变更：存储 cwd 修正 + mytiny CLI 封装 + ApprovalPolicy 门面移除

## 自检结果

| 检查项 | 结果 |
|--------|------|
| 文档三件套（spec/design/plan） | ✅ 落盘 + 时序合规（spec ≤ design ≤ plan） |
| typecheck / test / check / verify | ✅ 全绿（test 含 openhands-client 27 + transport 15 + tracker 8） |
| plan ticket 闭环 | ✅ 认领 → 验收打勾 → 已完成 |
| 对抗式审查（agent-5 全量） | ✅ 18 问题（2🔴+8🟡+8💭）处置 |
| 对抗式审查（agent-6 流程/文档重审） | ⚠️ 发现 1🔴（审查报告虚假"已补"记录）+ 5🟡 + 6💭 |
| git 分批提交 | ✅ 3 提交（02 骨架 / 03 定位修正 / 测试闭环） |

## 发现的问题

1. **plan 认领违规（pit57）**：03 文档工作做完状态还"待实施"——机制在 skill 但不在 AGENTS.md 硬规则，长会话稀释。预防：AGENTS.md 硬规则新增"开工前先认领"。
2. **plan 外变更未登记**：存储 cwd 修正 + mytiny CLI 中途拍板直接做，没登记 plan。预防：审查后补入 03 变更范围（伴随变更节）。
3. **审查报告虚假"已补"记录（本次最实质）**：上次审查 💭 项写"Blocked by 已补路径"，实际未改——审查报告的"处置"列不能当事实，需以工作区为证。预防：对抗式重审必须验证上次处置（本次 agent-6 抓到的正是这点）。
4. **03 缺 postmortem**：01/02 都有，03 过程教训最丰富却缺失（本次补写）——postmortem 是流程闭环的必要环节，不能跳过。
5. **失效 plan 处理不一致**：session-reuse 归档了，同级的 nuphus-mcp（被弃用）却悬挂"进行中"——决策推翻 → 归档 plan 应统一执行。

## 改进措施

1. **对抗式审查 = 验证闭环 + 找新问题**：不只查"现在合不合规"，要验证"上次说修好的真修好吗"（本次 agent-6 抓到虚假记录）。
2. **审查报告的"处置"列 ≠ 事实**：处置后必须复查工作区（git diff / 文件内容），不能只改报告文字。
3. **postmortem 与审查报告成对**：每次实施后必须写 postmortem（01/02/03 齐平），不能只有审查报告。
4. **决策推翻 → 归档 plan 统一执行**：session-reuse / nuphus-mcp 同款处理，防 frontier 污染。
5. **两 agent 分工审查（流程/文档 + 代码/spec 对照）**：本次验证中，agent-6 抓流程虚假记录、agent-7（待回）抓代码——分工比单 agent 全量更有深度。
