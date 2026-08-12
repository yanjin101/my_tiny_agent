# devlog: openhands-client（模块过程记忆——决策/坑/演进/未决）

> 本文件是 openhands-client 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **acp-hook 注入落地**（待接线）：`acpHookPatchCode` 定义完成+测试全绿，但 agent-server 启动处无 exec（注入零落地）。接线目标 = 约束 3（Bash 门控）——方向待定（agent 文件 disallowedTools vs acp-hook 注入）。**当前壳实际 auto-approve 全放行**（坑：比没有更危险）。
- **ToolStateTracker 接线**（候选）：no_progress→STUCK / escalate 判定层实现完整，无生产实例化——goal 会话监督原语候选，约束 3 评估。
- **IMemoryStore 类型残留**：memory/types.ts 接口声明保留（无实现，仅类型）——如需彻底清理由主 agent 定。

## 决策记录

- **底座接线状态治理**（2026-08-12，plan 36）：approval/guardrail 完整死链（零生产消费方）→ 归档 `archive/2026-08-12-dead-code/`；acp-hook/tool-state-tracker 保留待约束 3 接线。**防重开**：不再把 approval/guardrail 当"可用底座"（README 已标 ⚠️ 已归档）。
- **md 即知识源**（2026-08-12）：子 agent 开发本模块的知识源 = agent.md + README + devlog（不投喂主 agent 认知）。子 agent 产出与底座冲突 = md 信息不足 → 修 md 再重试。
- **审批/判定上移消费方**（2026-08-09）：本模块零业务判定（纯适配层）——审批/STUCK/escalate 判定归消费方（当时指 ToolStateTracker，现未接线）。
- **门面瘦身**（移植时）：index.ts 只保留核心导出 + createOpenHandsClient（删 cli/serve/tool-service re-export）。

## 坑记录

- **坑：死代码循环**（2026-08-12 死代码审查）：approval/guardrail/acp-hook/ToolStateTracker 全套底座实现+测试全绿但零接线——根因 = 底座未文档化（README 以"可用 API"姿态）+ 主 agent 投喂掩盖（coder 知识来自 prompt 非 md）。预防：README/agent.md 底座状态 ⚠️ 标注 + md 即知识源机制。关联：pit 无编号（治理级坑，plan 36 postmortem）。
- **坑：acp-hook 注入零落地**（2026-08-12 审查）：monkey-patch 指令定义完成但无端到端注入——"承诺了安全能力但实际壳 auto-approve 全放行"。预防：README 标注 ⚠️ 未接线（2026-08-12 已标）。
- **坑：审批入口误导**（2026-08-12 审查）：README "审批入口 = ToolStateTrackerOptions.allowPrefixes"——ToolStateTracker 无消费方，等于没有审批入口。预防：README 审批现状更正（壳 auto-approve + openhands-mcp confirm 命令面）。

## 演进里程碑

- **2026-08-12（plan 36）**：approval/guardrail 归档；README/agent.md 底座状态标注；md 即知识源治理
- **2026-08-12（plan 34）**：e2e-mcp env 注入 OH_BRAIN_MCP_CONFIG（大脑挂 brain-link）——本模块 transport 支持 mcp_config 传壳
- **2026-08-10**：run-subagent 骨架（plan 22 subagent-bridge）——judge/steer 复用
- **2026-08-08~09（移植）**：从 mypi 复制实现 + scope 原语解耦（02/03 移植）；approval/guardrail/acp-hook 定义
