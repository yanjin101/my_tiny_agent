# Postmortem：plan 36 死代码处置

> 创建日期: 2026-08-12 16:40
> 场景: 2026-08-12 死代码审查（explore agent-120）确认零消费方死代码后，按 plan 36 归档处置（物理隔离防 new agent 再造）+ 文档同步
> 关联: 审查报告 `project_develop_docs/audits/2026-08-12-dead-code-review.md` + `project_develop_docs/audits/2026-08-12-dead-code-cleanup-review.md`（成对）

## 过程回顾

1. **死代码审查**（agent-120，后台 new explore）：导出-消费方追踪，确认 approval/guardrail/acp-hook/ToolStateTracker/getProjectRoot/bridge/scanner/MemoryStore/subagent-runtime 等死代码/孤立底座 + README 描述缺口 + http-mcp 重复实现
2. **md 即知识源治理**（前置）：AGENTS.md 核心原则 + module-dev.md 自定义 agent + 4 处 README 底座状态修补 + openhands-client/agent.md 底座状态节
3. **plan 36**：归档 13 文件（approval/guardrail+测试/project/bridge/scanner/MemoryStore/subagent-runtime）→ archive/2026-08-12-dead-code/（保留目录结构）
4. **委托 coder**（agent-121，md 即知识源机制——任务书只给目标+边界）：归档 + 引用清理（run-all/openhands-client.test/memory/index）+ 文档同步（README/agent.md/spec/AGENTS.md 结构树）+ 保留标注（goalControlTool/mcpCallTool）——验证全绿
5. **主 agent 验收**：git diff 审查 + 处理 coder 报告的 7 处 md 缺口（self-discipline spec/design 等仍以"活组件"引用已归档代码）标注 + no-process-timestamp 归档路径豁免（check.config 加 archive/20）
6. **对抗式审查**（agent-122）：通过（无 🔴），2 🟡（subagent-runtime spec/design 横幅 + helpers spec/design 标注）+ 1 💭（develop-workflow 日期）全处置
7. **回归**：verify --strict 全绿，warning 回落存量

## 关键决策与坑

### 决策 1：归档 vs 接线——acp-hook/ToolStateTracker 保留待约束 3

- approval/guardrail 完整死链 → 归档（与 shell-guardrail 同款）
- acp-hook/ToolStateTracker 实现+测试完整且是约束 3（Bash 门控 / goal 监督）接线目标 → **保留不归档**（openhands-client/agent.md 底座状态标"待接线"）
- 理由：归档后可取回（archive 保留代码），但接线目标提前归档会丢失"即将接线"的上下文

### 决策 2：归档物理隔离（保留目录结构）

- 归档移 `archive/2026-08-12-dead-code/` 保留 `src/` 目录结构镜像（非 shell-guardrail 的平铺）——追溯/取回方便
- 归档后 new agent 看不到 src/ 下死代码 → 不会造重复（md 即知识源的物理层）

### 坑 1：md 失真循环的根因实证（wire 文件取证）

- coder wire 文件实证：子 agent 上下文 = 内置 system prompt + 任务书（zero context 属实），但主 agent prompt 投喂取证结论 → coder 不读源码验证 → 我的认知错误会传导且不被发现
- **教训**：任务书只给目标+边界，coder 知识必须从 md/源码重建（已固化 develop-workflow）

### 坑 2：归档路径引用触发 no-process-timestamp

- agent.md/README 引用 `archive/2026-08-12-dead-code/`（目录名含日期）→ no-process-timestamp 误报"开发过程性时间戳"
- **处置**：check.config.json `noProcessTimestamp.ignorePatterns` 加 `"archive/20"`（对齐既有 `"research/20"` 先例——归档目录名含日期是命名约定，非开发过程性信息）

### 坑 3：归档后 7 处文档仍以"活组件"引用（coder 报告，主 agent 修）

- self-discipline spec/design、shell-self-discipline、designs README、module-index、modules/subagent-runtime、agent-core、agent-profiles、develop-workflow 仍以"现有组件/已完成"姿态引用已归档代码
- **教训**：归档动作必须配套"全仓文档引用扫描"（grep 已归档符号名），否则 md 即知识源仍会误导 new agent——本轮由 coder 报告 + 主 agent 补修

## 验证

- 归档 13 文件逐字节一致（与 HEAD blob）；src/ 零残留生产 import（6 个符号 grep 验证）
- `npm test` 0 失败 / `npm run check` 0 error / `npm run verify --strict` 全绿
- 越界检查：acp-hook/tool-state-tracker/http-mcp/业务接线零改动
