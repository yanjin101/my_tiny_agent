# 死代码与孤立底座审查报告（2026-08-12）

> 创建日期: 2026-08-12 16:15
> 场景: 用户指出"底座功能移植时就已存在，因模块 README 描述不足，后续经常遗忘后自己造接线模块、孤立原有底座"——后台 explore 子 agent（agent-120，new 实例，只读）严格审查 src/ 与 built-in-cli/ 的导出-消费方关系，识别死代码/孤立底座/README 描述缺口。
> 关联 plan: `project_develop_docs/plans/36-dead-code-cleanup.md`（处置落地）

## 方法

- 导出清单：每个文件/模块 public 导出 + index 汇聚
- 消费方追踪：Grep 查每个关键导出的 import 引用——分真实业务消费方 / 仅测试引用 / 零引用
- 判定：零业务消费方 = 死代码；实现+测试完整但未接线到主流程 = 孤立底座

## 1. 死代码清单

| 文件:导出 | 引用情况 | 判定依据 |
|---|---|---|
| `src/openhands-client/approval.ts` `ApprovalPolicy` | 仅测试（approval.test.ts、openhands-client.test.ts） | spec 自认"当前无产品使用"；brain-link 曾 import 后删除；index 不导出 |
| `src/openhands-client/guardrail.ts` `GuardrailAnalyzer`/`parseRisk`/`RiskProvider` | 仅测试 + 被同为死链的 approval.ts 类型引用 | 消费方不存在（依赖方向注释自述"真实 LLM 由消费方注入"） |
| `src/openhands-client/acp-hook.ts` `acpHookPatchCode`/`guardrailDecision`/`LAYOUT_GUARD_PATTERNS` | 仅测试 | **注入未落地**：agent-server 启动处（service-manager `python -m openhands.agent_server`）无任何 exec/import patch 的代码 |
| `src/tools/harness/bridge.ts` `registerFromConfig` | 零引用 | 唯一消费 cli-harness scanner 的文件，本身无人 import；tsconfig 已 exclude |
| `src/cli-harness/scanner.ts` `scan`/`scanAll` | 仅被死代码 bridge.ts 引用 | 同上 |
| `src/helpers/project.ts` `getProjectRoot` | 零引用 | plan 03 改 process.cwd() 后无调用方；README 声称"如 memory-append 使用"不实 |
| `src/memory/MemoryStore.ts` `MemoryStore` | 零引用（仅 index re-export） | 已文档化死代码（agent.md 自述"无运行时引用"） |
| `src/tools/builtins/index.ts` `mcpCallTool`/`goalControlTool` | 仅自身 re-export + 各自测试 | index 无 importers（tools/index.ts 跳过 mcp/computer-use） |
| `src/screen-tools/entry.ts`（stdio 入口） | 仅 smoke 测试 spawn | 生产链路无 spawn（service 拉起 http-entry-screen；小脑 mcpConfig 指 http URL）——半死（smoke 保留） |

## 2. 孤立底座清单

| 文件 | 能力 | 应接线到哪 | 当前状态 |
|---|---|---|---|
| `acp-hook.ts` | ACP request_permission monkey-patch 门控（布局保护 reject） | agent-server 启动处（外部 SDK，需 wrapper/env 注入） | 定义完成+测试全绿，注入零落地 |
| `approval.ts` + `guardrail.ts` | 工具面审批决策链（白名单→guardrail LLM→escalate/reject） | 工具调用执行链 | 完整死链（spec 登记"当前无产品使用"） |
| `tool-state-tracker.ts` `ToolStateTracker`/`ToolStateStore` | no_progress→STUCK、escalate 解析、审批决策、踩坑落盘 | goal 会话监督 | 实现+测试完整，无生产实例化 |
| `tools/builtins/computer-use/goalControlTool` | 主 agent 工具面 goal 控制 | src/index.ts createTools 注册 | 未注册（README 声称"主 agent 工具面"与事实不符） |
| `tools/builtins/mcp/mcp-call.ts` `mcpCallTool` | 通用 MCP 客户端调用工具 | 同上 | 未注册；底层 mcp-client.ts 被 screen-tools 复用（活） |
| `subagent-runtime/` `executeSubagent` | 受控 subagent 执行（工具白名单+并行） | agent.ts/工具面接线 | 仅测试引用 |

## 3. 已接线的底座（确认非死代码）

- PhaseGuard / FactLog / StateStore / EventBus / state-machine：commands.ts 内部构造，随 OpenHandsClient 被 openhands-mcp/brain-link/e2e-mcp 真实消费 ✅
- trace-recorder：链路完整（goal-session → `.mypi/traces/conversations/` → judge 证据源）✅

## 4. 重复实现信号

- `src/screen-tools/http-mcp.ts` vs `src/openhands-tools/http-mcp.ts`：逐行几乎一致的 MCP streamable-http server（唯一差异 = 日志 env 变量名）——两处都自称"共享传输层"但互相没复用。**重复造轮子直接证据**（处置：单独 plan）

## 5. README 描述缺口（已随 md 治理修补）

- openhands-client/README：approval/guardrail/acp-hook 以"可用 API"姿态呈现（未标"未接线"）→ ✅ 已补 ⚠️ 标注
- screen-tools/README:37 entry.ts 描述不实 → ✅ 已标"遗留仅 smoke"
- helpers/README:9 getProjectRoot 描述不实 → ✅ 已标"零消费方待归档"
- openhands-mcp/README:13 goal_control "主 agent 工具面"不符 → ✅ 已标"已实现未注册"
- openhands-client/agent.md 底座接线状态节 → ✅ 已补（已接线 vs ⚠️ 未接线全景）

## 6. 根因与治理建议

**根因**：底座实现+测试全绿+文档声称可用，但主流程从未接线；主 agent 投喂掩盖（coder 知识来自 prompt 非 md）→ 知识不回流 md → 下个 new agent 依旧无知 → 造重复。

**治理（已落地/本 plan 落地）**：
- AGENTS.md「md 即知识源」原则 + 硬规则（子 agent 知识源=md，出问题修 md 再重试）——已固化
- `.agents/agents/module-dev.md`（知识纪律承载，kimi 原生 agent 文件）——已建
- README 底座状态 ⚠️ 标注——已修补
- 死代码归档处置——本 plan（plan 36）落地
- 后续机制：各模块 README API 清单加"消费方"列（防复发，待做）
