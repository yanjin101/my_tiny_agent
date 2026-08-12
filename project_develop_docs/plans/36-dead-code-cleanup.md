# Plan: 36-dead-code-cleanup — 死代码处置（2026-08-12 死代码审查结论落地）

> 创建日期: 2026-08-12 16:10
> 场景: 2026-08-12 死代码审查（explore agent-120，只读）确认 src/ 下存在大量"实现+测试全绿但零生产消费方"的底座与纯死代码——根因 = 模块 README 描述不足 + 主 agent 投喂掩盖（AGENTS.md「md 即知识源」原则已固化）。本 plan 按审查报告处置：归档无接线计划的死代码（物理隔离防 new agent 再造）、标注保留类、接线类留约束 3。
> 状态：已完成（2026-08-12：委托 coder agent-121 归档 + 引用清理 + 文档同步（验证全绿）+ 主 agent 验收（7 处 md 缺口标注 + archive 路径豁免）+ 对抗式审查 agent-122（通过，无 🔴，2 🟡 + 1 💭 全处置）+ postmortem 成对落盘 audits/2026-08-12-dead-code-cleanup-review.md + audits/2026-08-12-dead-code-cleanup-postmortem.md）
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md`（底座状态登记——归档后同步）
> 关联 design: `project_develop_docs/designs/openhands-client.md`（终态：会话复用 + 工具状态文件化）
> Blocked by: 无——可立即开工

## 死代码清单（审查结论，处置依据）

> 判定口径：零业务消费方（仅测试引用或门面 re-export 但无生产实例化）= 死代码/孤立底座。完整证据见审查报告（`project_develop_docs/audits/2026-08-12-dead-code-review.md`，成对落盘）。

### 归档类（移 `project_develop_docs/archive/`，与 shell-guardrail 同款——物理隔离防 new agent 再造）

| 文件 | 导出 | 审查判定 |
|------|------|---------|
| `src/openhands-client/approval.ts` | ApprovalPolicy | 完整死链（零生产消费方，spec 登记"当前无产品使用"；brain-link 曾 import 后删） |
| `src/openhands-client/guardrail.ts` | GuardrailAnalyzer / parseRisk / RiskProvider | 完整死链（无消费方构造 llm 注入，guardrail LLM 未接入执行链；被同为死链的 approval.ts 类型引用） |
| `src/openhands-client/approval.test.ts` + `guardrail.test.ts` | — | 随实现归档（run-all.ts 引用同步） |
| `src/helpers/project.ts` | getProjectRoot | 零引用（plan 03 改 process.cwd() 后无调用方） |
| `src/tools/harness/bridge.ts` + `src/cli-harness/scanner.ts` | registerFromConfig / scan / scanAll | 纯死代码（bridge 无人 import；tsconfig 已 exclude tools/harness + cli-harness） |
| `src/memory/MemoryStore.ts` | MemoryStore | 已文档化死代码（agent.md 自述"无运行时引用"）——归档或仅标注（选一） |
| `src/subagent-runtime/` | executeSubagent / executeSubagents | 仅测试引用（research 文档确认"缺接线"） |

### 保留标注类（不归档，README/agent.md 已标或本轮补）

| 文件 | 状态 | 说明 |
|------|------|------|
| `src/screen-tools/entry.ts` | ✅ 已标注（README） | smoke 测试保留，生产走 http-entry-screen 8123 |
| `src/tools/builtins/computer-use/goalControlTool` + `src/tools/builtins/mcp/mcp-call.ts` | 本轮标注 | "已实现未注册"——「主 agent 只挂 e2e MCP」约束下不注册（goal 观测走 e2e_*）；openhands-mcp README 已标 |
| `src/openhands-client/acp-hook.ts` | ⚠️ 保留待接线（不动） | 约束 3 Bash 门控接线目标（注入零落地）——接线方案待约束 3 方向定 |
| `src/openhands-client/tool-state-tracker.ts` | ⚠️ 保留待接线（不动） | goal 监督原语候选（no_progress→STUCK / escalate 判定层）——约束 3 评估 |

### 不做（本 plan 范围外）

- **acp-hook 接线 / ToolStateTracker 接线**：约束 3 方向未定（agent 文件 disallowedTools vs acp-hook 注入）——定后单独 plan
- **http-mcp.ts 合并**（screen-tools vs openhands-tools 重复）：代码重构，单独 plan
- **README 底座状态修补**：已随 md 治理完成（上一 commit）

## 变更范围

- 归档类：`src/openhands-client/approval.ts` + `guardrail.ts` + 对应测试 + `src/helpers/project.ts` + `src/tools/harness/bridge.ts` + `src/cli-harness/scanner.ts` + `src/memory/MemoryStore.ts`（归档或标注）+ `src/subagent-runtime/`（归档）→ 移 `project_develop_docs/archive/2026-08-12-dead-code/`（保留代码供追溯）
- 引用清理：`src/test/run-all.ts`（approval/guardrail 测试条目移除）、`src/openhands-client/openhands-client.test.ts`（ApprovalPolicy 引用处理）、`src/openhands-client/index.ts`（确认不导出——已确认）、其他 import 引用（grep 验证）
- 文档同步：`src/openhands-client/README.md`（approval/guardrail 节改"已归档"）、`src/openhands-client/agent.md`（底座状态节更新）、`src/helpers/README.md`、`AGENTS.md` 结构树（subagent-runtime/helpers 描述）
- **不改动**：acp-hook.ts / tool-state-tracker.ts（保留待接线）、http-mcp.ts、业务接线代码

## 验收标准（必填，可验证）

- [x] 1. 归档文件全部移 `project_develop_docs/archive/2026-08-12-dead-code/`（对应目录结构保留）
- [x] 2. `npm test` 全绿（引用清理干净——run-all/openhands-client.test 无残留引用）
- [x] 3. `npm run check` 无新增 error（结构树/README 同步）
- [x] 4. `npm run verify --strict` 全绿
- [x] 5. grep 验证：ApprovalPolicy/GuardrailAnalyzer/getProjectRoot/registerFromConfig/MemoryStore/executeSubagent 在 src/ 无生产 import（仅 archive 保留 + 文档引用）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（openhands-client.md 底座状态 + helpers.md/subagent-runtime.md 已归档标注）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-12-dead-code-cleanup-review.md）
- [x] postmortem 已落盘 audits/（成对：2026-08-12-dead-code-cleanup-postmortem.md）
- [x] 文档三件套一致（spec/design/plan——归档标注三件套同步）
- [x] 模块 README 同步（openhands-client/helpers/memory/cli-harness/tools——已归档标注）
- [x] AGENTS.md 结构树同步（subagent-runtime 移除 + cli-harness 标注 + 归档注释块）

## 前置条件

- [x] 死代码审查完成（agent-120，证据充分）
- [x] 用户拍板：归档处置（物理隔离防 new agent 再造）
- [x] README 底座状态修补已完成（md 治理 commit）

## 分步执行

### Step 1: 委托 coder（md 即知识源机制——module-dev agent 或 coder）

- 任务书：只给目标（归档死代码清单）+ 边界（不动 acp-hook/ToolStateTracker/http-mcp/业务接线）；**不投喂实现认知**——coder 自己读 AGENTS.md「md 即知识源」+ 本 plan + 目标模块 agent.md/README + 源码验证死代码状态
- 改动：归档移文件 + 引用清理（run-all/测试）+ README/agent.md/结构树同步
- 验证：`npm test` + `npm run check` + `npm run verify --strict`
- 回滚方式：git revert 实现 commit（归档文件仍在 archive，可移回）

### Step 2: 主 agent 验收

- 文件：git diff 审查（范围不越界——只归档类 + 引用清理 + 文档；acp-hook/tool-state-tracker/http-mcp/业务代码零改动）
- 验证：verify --strict + grep 验证零残留 import

### Step 3: 对抗式审查 + postmortem

- 文件：`project_develop_docs/audits/2026-08-12-dead-code-cleanup-review.md` + `project_develop_docs/audits/2026-08-12-dead-code-cleanup-postmortem.md`（真实路径，禁花括号）
- 验证：checklist 全勾 → plan 状态改"已完成"
