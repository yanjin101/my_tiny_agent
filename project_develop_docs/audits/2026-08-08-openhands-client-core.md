# OpenHands 消费层核心骨架移植 审查报告

> 时间：2026-08-08
> 场景: 审查 OpenHands 消费层核心骨架移植（复制实现 + scope 原语解耦）——门面瘦身消除 ESM 环、状态归属 Session 级、无硬编码路径
> 审查范围：`src/openhands-client/` 全部新增（11 核心文件 + README + 2 测试，参考源 = MYPI_REF）+ 门面瘦身 + package.json 依赖 + run-all 接入

## 总体评价

移植忠实且解耦到位：核心 11 文件复制完整（typecheck 零错误）、门面只保留核心导出（ESM 环消除）、状态归属符合 scope 原语（Session 级实例字段 + dir 注入）、无硬编码路径、测试覆盖全面（27 + 15 passed）。无 🔴 阻塞项。

## Spec 对照（第 6 维度，独立报告）

对照 `specs/modules/openhands-client.md`：

| 检查 | 结果 |
|------|------|
| spec 要求但缺失/部分实现 | 无——功能范围（8 命令 + 状态机 + 读写模型 + 审批 + 可插拔 Transport + 门面）全部落地；测试接缝（openhands-client.test.ts + transport-openhands.test.ts）接入 run-all 并通过 |
| scope creep | 无——Out of Scope 全部未做（serve/CLI/cu_*/e2e_*/tools/ 无任何文件引入）；`transport-openhands.ts` 的 "screen 工具服务" 仅注释提及（D-T-3 字段说明），无实际 import |
| 实现与决策冲突 | 无——核心决策（范围/依赖/门面瘦身/状态注入）均按 spec 登记实现 |

## 🔴 阻塞项（必须修复）

无。

## 🟡 建议项（应该修复）

无。

## 💭 小改进（锦上添花）

1. **`src/openhands-client/index.ts:5` 注释提到"删 cli/serve/tool-service"** —— 属于移植过程说明（历史参考），保留有价值；若未来做 serve/CLI 阶段，此注释自动过时，届时更新。
2. **SDK+zod 依赖已引入但核心骨架不 import** —— 用户拍板预留（后续 e2e/http-mcp 阶段用）；package.json 有依赖、tsconfig 无 import 报错，符合预期。可选：后续阶段开始用时再确认版本。
3. **`transport-openhands.ts` 无测试覆盖率之外的端点细节** —— 15 个测试已覆盖 REST 端点映射 + WS 事件解析 + 集成 run 全链路，足够。

## 统计

| 级别 | 数量 |
|------|------|
| 🔴 阻塞项 | 0 |
| 🟡 建议项 | 0 |
| 💭 小改进 | 3（均保留，无必需修复） |
