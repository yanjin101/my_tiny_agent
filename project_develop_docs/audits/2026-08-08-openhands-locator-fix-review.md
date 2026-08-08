# 03-openhands-locator-fix 代码审查报告

> 时间：2026-08-08
> 场景: 审查 03-openhands-locator-fix（openhands-client 定位修正：适配层薄 + 小脑 call 级 + 事件透传 + ToolStateTracker 消费方判定层 + 工具状态文件化）的代码改造
> 审查范围：src/openhands-client/（commands/state/types/transport-openhands/tool-state-tracker/index + 测试）+ spec/design/plan 三件套
> 依据: 本项目 audits/README 5 支柱 + spec 对照；本报告含后台对抗式审查（agent-5）发现处置记录

## 总体评价

代码改造质量高：事件透传化彻底（判定逻辑零残留）、call 级会话自洽（run/goalStart 总是 sessionNew + resetTaskState 清 session_id）、ToolStateTracker 判定层 + 工具状态文件（Agent 级分区）实现完整、scope 原语正确（App 工厂 + call 级实例 + Agent 级工具状态）。typecheck ✓ / 测试全绿（openhands-client 27 + transport-openhands 15 + tool-state-tracker 7）/ check 20 项 0 error / verify 全绿。

## Spec 对照（第 6 维度，独立报告）

对照 `specs/modules/openhands-client.md` 决策表（11 条）：

| 检查 | 结果 |
|------|------|
| spec 要求但缺失/部分实现 | 修复前：createOpenHandsClient.allowPrefixes 契约残留（决策 4 改了接口定义没同步）——已修（spec/README 归一为 ToolStateTrackerOptions） |
| scope creep | 无——未越界做 Out of Scope（serve/CLI/cu_*/e2e_*/screen 未引入） |
| 实现与决策冲突 | 修复前：ApprovalPolicy 从门面导出（决策 4"适配层不持判定"冲突）——已修（移除导出）；spec §功能范围"审批决策器 ApprovalPolicy"表述已同步 |

## 🔴 阻塞项（必须修复）——已全部修复

1. **03 plan 未闭环**：验收标准未勾 + 状态行过期 + 无 review 报告 → 本次已补（本报告 + 验收打勾 + 状态改已完成）
2. **spec 接口契约 allowPrefixes 不一致**（spec/README/代码三处两版）→ 已归一（审批入口 = ToolStateTrackerOptions）

## 🟡 建议项（应该修复）——处置

| # | 发现 | 处置 |
|---|------|------|
| 3 | plan 外变更（存储 cwd 修正 + mytiny CLI）无登记 | ⏳ 待处理：补 plan 登记或并入 03 变更范围明示（审查后遗留，见下） |
| 4 | session-reuse.md 失效 plan 污染 frontier | ✅ 已归档（标注被 03 取代） |
| 5 | baseline 新增 2 条违反"只减不增" | ✅ 已归档 computer-use-openhands-client-core.md + 删 2 条 baseline |
| 6 | 02 版 design 被覆盖未归档 | ⏳ 待处理：02 design 已无法从 git 恢复（初始提交前）——03 design 头部已注明"替代 02 版" |
| 7 | ApprovalPolicy 死代码（门面导出但无消费者） | ✅ 已移除门面导出（approval.ts 保留为消费方组件） |
| 8 | errorSource 生成侧缺失（transport 不产出标注） | ✅ 已补 transport-openhands.ts（status=error/failed → errorSource:"tool"） |
| 9 | 模块 README 过期（死链 + 缺 03 内容） | ✅ 已重写（结构树/API/Scope 表/链接更新） |
| 10 | 02"已完成+归档"但代码未提交 | ⏳ 待处理：git 提交时按 plan 边界分批（02/03 分离） |

## 💭 小改进（保留，已记录）

- design 过程残留（"本版为定位修正"）——头部场景标注，可接受
- notifyStuck 复用 escalate Fact 类型——审计语义混用，后续拆 Fact 类型
- transport_error 不清 noProgressStreak——边界行为，后续评估
- tryExtractEscalate 严格匹配（带空格 JSON 变体解析不到）——后续放宽
- 03 plan Blocked by 格式（应为路径）——**重审（agent-6）发现此前记录"已补路径"与实际不符（实际未改），本次已补为归档路径**

## 统计

| 级别 | 数量 | 状态 |
|------|------|------|
| 🔴 阻塞项 | 2 | ✅ 已修复 |
| 🟡 建议项 | 8 | ✅ 5 修复，⏳ 3 待处理（plan 外变更登记 / 02 design 归档说明 / git 分批提交） |
| 💭 小改进 | 5 | 保留记录 |
