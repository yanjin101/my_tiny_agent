# 审查报告: plan 25（judge/steer 拆两版本）

> 创建日期: 2026-08-10 18:50
> 场景: plan 25 对抗式审查——judge（验证裁决）/ steer（监督纠偏）命名与端点解耦。双路审查：openhandsserve-reviewer（代码）+ openhandsserve-doc-reviewer（文档/流程）。
> 审查对象: plan 25 全部变更（serve 端点改名 / 常量 / 类型 / 测试 / 监督桥脚本 / 文档术语解耦 / 术语表登记）

## 审查结论

**无 🔴 阻塞违规**——红线零改动（runSubagent 骨架 / judge 命令 / subagent-mcp 工具契约 / 异步 subagent 端点），代码层改名彻底（src/ 下 `api/judge/check|DEFAULT_SUPERVISOR_TASK|JudgeCheckRequest` 零命中），测试双绿（serve 35→36 + judge 25），check 25/25。

## 🟡 建议修（已全部处置）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🟡-1 | serve.test.ts | 旧路径 `/api/judge/check` 404 无专门断言（plan 验收标准 1 落点缺失） | ✅ 补测试：旧路径 → 404 + `ERR_OPENHANDS_SERVE_NOT_FOUND`（serve 36 passed） |
| 🟡-2 | specs/modules/subagent-bridge.md | spec 内部 6 处 judge 残留（L15"调用 judge/监督者会话"/L53"judge 只提醒"/L18,39,51,86"judge 骨架"）与 design v2 不一致 | ✅ 整份 spec 重写对齐 design v2（judge/steer 术语解耦；用户原话引用保留） |
| 🟡-3 | plans/25 变更范围 | "不改动 subagent-mcp"与实际已改 description 不符 | ✅ 变更范围补记 subagent-mcp.ts + openhands-tools README + brain-subagent spec/design（注明为验收标准 5 服务） |

## 💭 想法登记（已处置/保留）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 💭-1 | serve.test.ts mock 命名 | judgeMock/judge-mock/judge-1 测试 fixture 过时 | ✅ 改 steerMock/steer-mock/steer-1（44+15+14 处 replace_all） |
| 💭-2 | brain-subagent spec L26 | "CLI 版…judge / bash curl…监督桥"未显式标注 steer | 保留（行文精度低于 serve README 但无误导；serve README 已明确"judge 不属监督重启路径"） |
| 💭-3 | designs/openhands-serve.md | 仅 1 处 steer 更新点，静态页不涉 judge/steer | ✅ 确认合规（无需改） |
| 💭-4 | devlogs pit69 | 引用改名前的 `DEFAULT_SUPERVISOR_TASK` | 保留（历史坑记录豁免；postmortem 注明旧名→`DEFAULT_STEER_TASK` 映射） |
| 💭-5 | "subagent CLI" 无对应命令 | 指"重新启动监督桥 bash"非 openhands-cli 命令 | 保留（pre-existing plan 22/24；serve README 已加澄清，可选术语表登记后续） |

## 合规确认（双路审查共认）

- 红线零改动：run-subagent.ts / judge.ts / judge.test.ts git diff 零改动；subagent-mcp.ts 仅 description 文本
- 代码层改名彻底：端点/常量/类型/响应字段全 steer 化 + 注释同步（plan 25 背景行"judge 归还验证裁决"）
- 错误码透传保留（`ERR_SUBAGENT_BRIDGE_*` 原样 + 兜底 `ERR_SUBAGENT_BRIDGE`）
- 路由模式无退化（if-match 序列 + 通用 404 兜底）
- 术语表登记正确（judge = 验证裁决 / steer = 监督纠偏，6 列格式对齐）
- 决策可追溯（spec 决策表"命名现状"拆两版本 + 用户原话）
- 未提交（17 项变更）符合"验收 → 审查 → 处置 → 提交"节奏

## 结论

**可闭环。** 全部 🟡/💭 已处置或登记保留；验收标准 1-6 达成（serve 36 + judge 25 + check 25/25 + grep 零命中 + 文档术语解耦 + verify 全绿实测）。后续：postmortem → 勾 checklist → 标"已完成" → 提交。
