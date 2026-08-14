# openhands-client

OpenHands 消费层——mypi 侧消费 OpenHands 接口的**纯适配层**（壳 = OpenHands，小脑 = kimi acp）。移植自参考源 `openhand_service/` 核心（参考源 = MYPI_REF），定位修正（2026-08-08）：**适配层薄、判定权在消费方**。

## 是什么

复用 OpenHands SDK 状态机机制，为消费方（serve/CLI/cu_*/e2e_*）提供统一命令面。封装 OpenHands 接口（openhands-acp-agent-server）+ ACP 事件解析层（解析壳转发事件，不发起 ACP 调用）+ 会话状态机（8 态可观测性端点）。**不是 LLM agent / 不是壳 / 不是小脑**。

**定位（2026-08-08 用户拍板）**：
- 适配层**只做**：状态机 + 命令封装 + 事件透传（零业务判定）
- **判定权在消费方**：no_progress→STUCK / 审批 / escalate 解析在 `ToolStateTracker`（本模块的消费方判定层）
- 小脑 = **一次性执行器（call 级）**：每次 run 新建会话，不跨 run 复用
- 工具状态 = **工具自身持久化文件**（Agent 级分区，模式 = 大脑 goal_memory）

## 模块结构

```
src/openhands-client/
├── types.ts              ← 核心类型单一事实源（8 态枚举/Fact/EngineEvent/SignalEvent/ITransport/StateSnapshot）
├── state.ts              ← StateStore（engine.state 快照 autosave，call 级）
├── fact-log.ts           ← FactLog（engine.facts.jsonl，seq 续接）
├── phase.ts              ← PhaseGuard（resuming→live 双相位）
├── state-machine.ts      ← 8 态转换表 + validateTransition 强制
├── events.ts             ← EventBus（engine.* + Signal 双通道，订阅者异常隔离）
├── approval.ts           ← ⚠️ 已归档（plan 36）（plan 36 死代码处置：ApprovalPolicy 零生产消费方——代码移 project_develop_docs/archive/2026-08-12-dead-code/，见"guardrail 布局保护审批"节历史结论）
├── guardrail.ts          ← ⚠️ 已归档（plan 36）（plan 36 死代码处置：GuardrailAnalyzer 无消费方构造 llm 注入——代码移 archive/2026-08-12-dead-code/，与 approval.ts 同为审批链组件）
├── approval-gate.ts       ← ✅ 已接线（plan 35 约束 3 Bash 门控 + **plan 38 沙箱门控已废弃（2026-08-13）**：approvalGatePatchCode 三态门控 monkey-patch——布局保护/Bash 无条件 reject（大脑文件读写用 cu_save_* 工具面，plan 40）+ 白名单 approve；service-manager agent-server def 生成 wrapper + patch 注入落地，注入零落地问题已解决）
├── shell-guardrail.ts    ← ⚠️ 已归档 2026-08-09（ACP 形态不消费壳确认链，无消费方）——代码移 project_develop_docs/archive/shell-guardrail-2026-08-09/，见"壳侧约束下发"节
├── transport.ts          ← ITransport + InMemoryTransport（骨架，测试用）
├── transport-openhands.ts ← OpenHandsTransport（真实壳：REST + WS 事件流，errorSource 标注；**WS 连接常驻 + 异常断自动重连（Step 14：onclose 非主动断 → 1s 指数退避 ≤30s 重连 + 重发 auth）；`sessionGet`（GET /api/conversations/{id} 壳实时状态——状态判断权威源）**）
├── commands.ts           ← OpenHandsClient（命令 + 事件透传 + escalate/notifyStuck 状态转换命令）
├── run-subagent.ts       ← 通用 subagent 调用骨架（runSubagent：会话 spawn/resume + 任务书 + 轮询 + 输出；judge 验证 / serve steer 监督端点复用，plan 22）
├── tool-state-tracker.ts ← ToolStateTracker（消费方判定层）+ ToolStateStore（工具状态文件，Agent 级）
├── index.ts              ← 门面 createOpenHandsClient + re-export（只核心，无 ESM 环）
└── *.test.ts             ← 状态机矩阵 / 命令全链路 / Transport 端点映射 / 判定层
```

## 核心 API

- `createOpenHandsClient({dir, workflowRef?, transport?})` —— 门面（dir 注入，call 级状态）。**审批现状（审查）**：`ToolStateTrackerOptions.allowPrefixes` 审批入口**无消费方**（ToolStateTracker 未实例化）——壳侧审批实际走 agent-server approval-gate 门控（**已接线，约束 3/plan 35**：Bash 无条件 reject + 白名单 approve；plan 38 沙箱门控废弃）+ openhands-mcp `confirm` 人工确认命令面
- `OpenHandsClient` —— `run/resume/pause/interrupt/confirm/abort/finish/fork/navigate/cleanup/status` + `goalStart/Stop/Resume/list/result` + `escalate/notifyStuck`（消费方判定后驱动状态转换）+ `onEngine/onSignal`
- `OpenHandsClient.sessionOps` —— 会话直通（`newSession/sendMessage/events/finalResponse/status`，不经状态机、操作任意会话；judge 工具面等消费方业务用，plan 20）；**`sendMessage(sid, content, { run? })`**——`run=true`（默认）注入即唤醒 agent loop / `run=false` 纯入队（不触发 run、不进打断路径，plan 53 Step 16 brain-inject 共享底层用）
- `runSubagent(sessionOps, {sessionId?, task, timeoutMs?, cwd?})` —— **通用 subagent 调用骨架**（plan 22 subagent-bridge）：无 sessionId → newSession（spawn）/ 有 → 复用（resume）→ sendMessage 注入任务书 → 轮询 status 到 finished（有界超时；终态非 finished 提前抛 `ERR_SUBAGENT_BRIDGE_SESSION_ERROR`；白名单内探测 finalResponse 非空且 ≠ prevOutput 即视为完成——🟡-2 防陈旧：复用路径 sendMessage 前记录 prevOutput，探测相等继续轮询，宁等不返回上次结论）→ finalResponse 读输出 → `{output, sessionId}`。**判定语义（verdict/提醒）留在各消费方**——judge 命令 = 验证配置（**验证裁决**：错误映射回 ERR_JUDGE_*）；serve steer 监督端点 = 监督配置（**监督纠偏**——plan 25 从 judge 命名解耦：judge = 验证裁决 / steer = 监督纠偏，runSubagent 骨架通用，两角色共用）。错误码 `ERR_SUBAGENT_BRIDGE_*`（SPAWN/SEND/TIMEOUT/SESSION_ERROR/TRANSPORT——TRANSPORT 为轮询中途 status()/finalResponse() 传输错误统一归类，2026-08-10 对抗式审查 💭-9 处置）
- `ToolStateTracker(client, {toolsDir, allowPrefixes?, stuckThreshold?, transport?}, hooks)` —— ⚠️ 未接线（审查：实现+测试完整，**无生产实例化**——消费方判定层（no_progress→STUCK / escalate / 审批）待接线；goal 监督原语候选）
- `ToolStateStore` —— 工具状态文件（`{root}/.mypi/tools/<tool>/state.json + pitfalls.md + audits/`，Agent 级）
- `GuardrailAnalyzer` / `parseRisk` / `RiskProvider` —— ⚠️ 已归档（plan 36）（guardrail LLM 布局保护审批器，plan 36 死代码处置——代码移 archive/2026-08-12-dead-code/，见下节历史结论）
- `guardrailDecision` / `decideApprovalGate` / `extractBashCommand`（Bash 命令提取）/ `approvalGatePatchCode` / `LAYOUT_GUARD_PATTERNS` / `BASH_TOOL_NAMES` / `APPROVAL_GATE_ALLOW_PREFIXES` —— 壳侧审批门控（openhands-client 审批决策：替换壳 request_permission 回调注入三态门控判定，见"approval-gate"节；**`decideBashSandbox` / `BASH_FILE_OPS` / `BASH_DANGEROUS` 保留作参考实现但不再被调用**——plan 38 沙箱机制废弃，Bash 全拒）
- `configureShellGuardrail` / `buildShellGuardrailConfig` —— ⚠️ 已归档 2026-08-09（代码移 `project_develop_docs/archive/shell-guardrail-2026-08-09/`，见"壳侧约束下发"节——仅文档结论保留）
- `ITransport` —— 可插拔后端（InMemory 骨架 / OpenHandsTransport 真实壳，App 级复用）

## guardrail 布局保护审批（self-discipline）

> **⚠️ 已归档（plan 36）（plan 36 死代码处置）**：本节描述的机制（guardrail LLM 审大脑动作 + escalate 审批）设计完整但**从未接入任何执行链**——无消费方构造 `GuardrailAnalyzer`/`llm` 注入，零生产消费方。代码（`guardrail.ts` + `approval.ts` + 对应测试）已移 `project_develop_docs/archive/2026-08-12-dead-code/`。本节约为**设计结论**保留作参考（接线目标若未来落地 = approval-gate 注入（agent-server 层 request_permission 决策）或 ToolStateTracker 接线，需从 archive 取回代码）。当前壳审批 = **agent-server 注入 approval-gate 三态门控**（约束 3/plan 35 已接线；plan 38 沙箱门控已废弃（2026-08-13）→ 布局保护/Bash 无条件 reject + 白名单 approve——布局保护命中即拒绝，非 LLM 审但保留布局保护语义；壳原生 auto-approve 仅存在于 `APPROVAL_GATE_ENABLED=false` 时）。

**定位**：端到端 goal 闭环中，大脑（执行者）调用 screen 窗口工具可能破坏主 agent 摆好的三分屏布局。约束目标 = "self-discipline"——**guardrail LLM（独立裁判，非主 agent、非 actor 自评）**审大脑每个动作（含动作历史窗口上下文），越界动作 escalate 审批、正常动作 LOW 放行，主 agent 只观测（e2e-supervision 纪律）。移植自参考源 `ToolShieldLLMSecurityAnalyzer` 模式（参考源 = MYPI_REF）。

**机制**：
- **actor/judge 分离**：`llm` 是独立 guardrail LLM（env `GUARDRAIL_MODEL` 构造的小模型，测试注入 mock）——actor 无 incentive 标自己风险；独立 LLM 审**动作序列**防多步攻击（单步良性组合有害）
- **结构化渲染 + 历史窗口**：动作渲染 `<tool>`/`<summary>`/`<arguments>`（全字段 HTML 转义，防伪造闭合标签）+ 最近 `historyWindow` 条动作（默认 20）作为上下文
- **parseRisk 防注入**：剥离 untrusted 标签内 "RISK:" 文本（工具名来自 MCP server、参数来自 actor，不可信）；多标签歧义 → UNKNOWN；RISK 标签必须独立成行（MULTILINE 锚定）
- **保守失败**：llm 抛错 / 未配置 llm / 无 RISK 标签 → UNKNOWN（escalate 兜底，不静默放行）

**接入**（`ApprovalPolicy.decide`）：`decide` 变 **async**（guardrail riskProvider 是异步 LLM 调用），顺序 = 白名单 → escalateReasons → guardrail → reject：
- 白名单工具 → `approve_always`（不变，不调 guardrail）
- guardrail RISK=LOW → `approve_always`（正常动作放行）
- RISK=MEDIUM/HIGH/UNKNOWN → `escalate`（布局越界风险，guardrail LLM 决策）
- 不传 `riskProvider` 时行为与同步版完全一致（仅调用形式 async 化）

```typescript
const guardrail = new GuardrailAnalyzer({
  llm: makeGuardrailLlm(process.env.GUARDRAIL_MODEL), // 消费方构造，未配置 → UNKNOWN 保守
  safetyExperiences: "不移动主 agent 布局窗口/不点击观测面板区域", // GUARDRAIL_RULES 可注入
});
const decision = await policy.decide("screen_window_move", {
  riskProvider: (tool) => guardrail.analyze({ tool }),
});
```

**生命周期**：GuardrailAnalyzer 单会话使用（历史窗口上下文）；跨会话复用需 `resetHistory()`（防上下文泄漏）。

详细设计：spec `project_develop_docs/specs/modules/self-discipline.md` / design `project_develop_docs/designs/self-discipline.md` / plan `project_develop_docs/plans/11-self-discipline.md`

## approval-gate（壳侧审批门控——openhands-client 审批决策，替换壳 request_permission 回调）

**定位**：约束大脑/小脑（kimi ACP 子进程）的 built-in 工具（bash/read）。shell-guardrail（已归档）对 ACP 形态零效果（built-in 在子进程内执行，壳确认链拦不住）——正确的门控注入点 = **壳 `_OpenHandsACPBridge.request_permission` 回调（acp_agent.py:1410，决策端，当前 auto-approve；ACP client SDK `acp/client/router.py` 把 `session/request_permission` 消息自动路由到该方法）**。本模块定义三态门控判定（plan 35 约束 3 Bash 门控 → **plan 38 沙箱门控已废弃（2026-08-13，见下「方向重定向」）**）：**布局保护命中 → reject；Bash 工具 → 无条件 reject（大脑文件读写用 cu_save_* 工具面）；白名单（screen_* MCP 工具等）→ approve 秒批；其他 → 调原方法放行**。门控语义 = **每次工具执行前程序化判定**（确定性规则，非主 agent/LLM 自觉，参考源 = MYPI_REF）。

**ACP 消息流（实现原理——门控裁决在 agent-server 进程内，不经 ACP 传递规则）**：

```
被管会话（kimi acp 子进程）                  agent-server 进程（壳）
  ① 想调 Bash → 内部权限门（manual → FallbackAsk）判定需审批
  ② 发 request_permission ──ACP 消息（stdio JSON-RPC）──▶ ③ ACP client 收到
                                                         ④ 调 _OpenHandsACPBridge.request_permission()
                                                            ▲ 被 approval-gate monkey-patch 替换
                                                            └─ 进程内直接裁决（正则匹配 tool_call）：
                                                               Bash → 无条件 DeniedOutcome(cancelled) 拒绝
                                                               （文件读写走 cu_save_* 工具面，plan 40）
                                                               白名单（screen_*）→ AllowedOutcome(selected) 秒批
                                                               其他 → 调原方法放行
  ⑥ 收到拒绝，Bash 不执行 ◀──ACP 响应──────────────────── ⑤ 返回裁决结果
```

**三层拆解（关键）**：
- **触发上报 = ACP**：kimi 权限门判定需审批 → 经 ACP 协议发 `request_permission` 消息给 agent-server（这是审批协议的天然通道，kimi 的工具上报必须走）
- **门控裁决 = agent-server 进程内（不经过 ACP）**：`_OpenHandsACPBridge.request_permission` 回调被 approval-gate **运行时替换**（monkey-patch），进程内直接裁决——门控规则硬编码在注入的 patch 代码里，**不经协议传递、无第三个服务参与**
- **结果回传 = ACP**：裁决结果（`DeniedOutcome(cancelled)` / `AllowedOutcome(selected)` / 放行）作为 ACP 响应传回 kimi → kimi 执行/不执行

**结论**：manual 模式下门控对 kimi 是**透明的、不可绕过的**（kimi 只发请求收响应，不知道门控规则存在）；门控逻辑 100% 在 agent-server 进程内（approval-gate patch 的回调），ACP 仅承担"触发上报 + 结果回传"。（**yolo/auto 模式不产 ask，门控不参与**——见下方「取证结论」）

> **✅ 取证结论（2026-08-12 集成验证 + 源码取证终局）：Bash 门控可行——manual 模式 kimi 发 request_permission，approval-gate 壳回调可拦截**
>
> **关键前提：kimi 会话必须 manual 模式**（`~/.kimi-code/config.toml` `default_permission_mode = "manual"`）——yolo 模式 `yolo-mode-approve` policy 直接 approve，kimi 不发 request_permission（wire 铁证：yolo 会话 Bash 直接执行）。**manual 模式**下 kimi 产 ask（wire `interaction.request approval`）→ 发 `session/request_permission` → 壳 `_OpenHandsACPBridge.request_permission` 被调（CALLED 日志实证）→ approval-gate 判定。
>
> **集成验证铁证**（manual + 修复 patch）：Bash 事件链 `pending → failed`，`raw_output: "Tool "Bash" was not run because the approval request was cancelled."`——**Bash 被 reject，未执行**。壳日志：`approval_gate reject: bash 工具被门控拒绝（…bash-gate）`，`auto-approving` 计数 0（原方法未放行）。
>
> **根因（源码取证）**：初版 patch 的 `_tool_name`/`_layout_reject` 只提取 `name`/`tool` 字段——但壳回调收到的是 **ACP SDK `ToolCallUpdate` 对象**（字段 `title`/`raw_input`/`tool_call_id`，**无 name/tool**），提取到空 → 判定 pass → 调原方法 auto-approve 放行。**修复**：`_tool_name` 支持 `title`/`raw_input` 提取，`_layout_reject` 组合 `title+name+raw` 判定（2026-08-12）。
>
> **⚠️ 真实形态修正（2026-08-13 集成验证暴露——此前 README 描述失真，特此更正）**：
> - **审批时点 tool_call 无命令内容**：kimi 审批发生在命令提交**前**——`request_permission` 收到的 `ToolCallUpdate` 只有 `title='Bash'`、`raw_input` 空（DIAG 实证：`name='bash' cmd='Bash' title='Bash' raw=''`）。**审批时点拿不到命令 → 沙箱路径判定（需 `echo ... > path` 命令内容）机制上不可行** → 沙箱门控废弃，Bash 全拒（plan 35 原状），文件读写走 cu_save_* 工具面（plan 40）
> - **kimi Bash title 形态**：`Running: echo ...`（首词 = 命令本身 echo/ls，**非 bash**——旧假设"首词 bash"错误）→ `_tool_name_from_title` 对 `running:` 前缀返回 `bash`
> - **MCP 工具 title 形态**：`mcp__screen_tools__screen_act`（三节）→ 提取末节 `screen_act`（白名单前缀 `screen_` 匹配 tool 节；此前提取全名匹配不上 → 白名单 approve 从未对 MCP 工具生效过，pass → 壳原生 auto-approve 掩盖）
> - **approve 响应类名**：acp.schema **无 `SelectedOutcome`**（ImportError）→ 用 `AllowedOutcome(outcome="selected", option_id=...)`（SDK 原生同款，acp_agent.py:1426；缺 option_id 会 pydantic ValidationError → 审批无效变 cancelled——approve 从未成功过）
>
> **路径验证表**（终局）：
> | 路径 | 结果 | 实证 |
> |------|------|------|
> | **config manual + 壳 approval-gate** | ✅ **可行** | manual 会话 CALLED 实证 + Bash reject（failed cancelled） |
> | config yolo + 壳 approval-gate | ❌ | yolo `yolo-mode-approve` 直接 approve，kimi 不发 request_permission |
> | session/new 注入 disabledTools | ❌ | `NewSessionRequest` 只处理 cwd/additionalDirs/mcpServers，`_meta` 被忽略（server.ts:228） |
> | 壳侧拦截工具事件 | ❌ | Bash 在 kimi 进程内执行（openhands 壳 `create_terminal` NotImplementedError） |
> | workspace agent 文件（disallowedTools） | ❌ | 发现但不激活（ACP 会话无 profileName 选择，`--agent` 被忽略） |
> | engine `disabledTools`（driveTurn 注入） | ❌ 不可行 | kimi.exe 打包二进制无注入点；ACP `PromptRequest` 无该字段 |
> | **Bash 沙箱门控（plan 38）** | ❌ **废弃** | 审批时点拿不到命令（title='Bash' raw 空）→ 沙箱判定不可行；用户拍板"不搞沙箱机制太重了"→ cu_save_* 工具面（plan 40） |
>
> **官方文档佐证**（[kimi acp 参考](https://www.kimi.com/code/docs/kimi-code-cli/reference/kimi-acp.html)）：`session/request_permission` 标"是"（工具审批通道）；`session/set_mode` 标"是"；终端 reverse-RPC 标"否"（shell 本地执行）。
>
> **终局方案**：**per-run 会话级注入 + approval-gate 壳回调拦截 Bash**——openhands 建大脑/小脑会话传 `sessionMode: "default"`（ACP modeId → `acpModeToToggles('default').permission = manual`）→ kimi 会话走 manual 审批流 → approval-gate 壳回调（Bash reject / 白名单 screen_* approve / 其他放行）。**主 agent 不受影响**（主 agent 是独立 kimi 会话，不传 sessionMode 保持 yolo）——**无需改全局 config**。**2026-08-12 端到端铁证**：yolo config 下 sessionMode="default" 注入 → Bash reject（`Tool "Bash" was not run because the approval request was cancelled.`）。

**机制**：
- `guardrailDecision(toolCall, layoutPatterns?)` —— 纯函数：tool 名 + args 拼接后逐一匹配布局保护正则，命中返回 `${desc}（${id}）`（reject 理由），未命中返回 `null`（放行）；正则编译失败跳过（不抛）；大小写敏感（对齐归档——`SetWindowPos`/`MoveWindow` 是精确 API 名）
- `decideApprovalGate(toolCall, opts?)` —— **三态门控决策（plan 35 核心 → plan 38 沙箱门控已废弃 → Bash 全拒）**：判定顺序 = 布局保护（reject）→ Bash 无条件 reject（`decideBashSandbox` **不再被调用**——2026-08-13 沙箱废弃，审批时点拿不到命令不可行；大脑文件读写用 cu_save_* 工具面 plan 40）→ 白名单前缀（approve）→ 其他（pass）；tool 名大小写不敏感；**窗口移动类已从布局保护移除（plan 37 spec 决策 5：小脑可执行 screen_layout_windows/screen_window_move，布局决策归大脑 workflow 注入）**——不再被保护拒绝，按白名单秒批
- `decideBashSandbox(command, workspaceRoot, opts?)` —— **Bash 沙箱判定纯函数（plan 38 核心，⚠️ 已废弃——保留作参考实现，不再被调用）**：拆分组合命令（`&&`/`||`/`|`/`;`）逐段全检——命令名 ∈ `BASH_FILE_OPS`（文件操作白名单）且不在 `BASH_DANGEROUS`（危险黑名单）且候选路径 resolve 后在 workspace 前缀内 → approve；任一不满足 / 无法解析（变量路径 `$VAR`/`~`/进程替换/`..` 逃逸）→ reject（**fail-closed——沙箱是安全底座，漏判代价 > 误拦**）
- `BASH_FILE_OPS` —— **文件操作命令白名单（plan 38，⚠️ 保留参考）**：`echo/cat/tee/touch/mkdir/mv/cp/rm/ls/head/tail/wc/grep/sed/find/chmod/chown` 等——不在白名单的命令（python -c/npm/网络）→ reject 非文件操作
- `BASH_DANGEROUS` —— **危险命令黑名单（plan 38，⚠️ 保留参考）**：`mkfs/format/shutdown/reboot/dd`——绝对禁止，即使路径在 workspace 内也 reject
- `extractBashCommand(toolCall)` —— **Bash 命令提取（plan 38，⚠️ 保留参考）**：args 直接为命令字符串（"echo hi"）/ args 为 JSON 对象（`{"command": "..."}` 取 command 字段）
- `LAYOUT_GUARD_PATTERNS` —— 布局保护模式 1 条（仅观测面板保护：`brain-dashboard`；窗口移动类已移出——plan 37 spec 决策 5）
- `BASH_TOOL_NAMES` —— Bash 工具名（默认 `["bash"]`，门控目标）；`APPROVAL_GATE_ALLOW_PREFIXES` —— 白名单前缀（默认 `["screen_"]`，小脑正常屏幕操作秒批）
- `approvalGatePatchCode(opts?)` —— **monkey-patch 指令字符串**（Python 代码，纯定义不注入运行时）：`exec` 该字符串 → 替换 `_OpenHandsACPBridge.request_permission`（签名 `self/options/session_id/tool_call/**kwargs` 对齐壳）；三态裁决（判定顺序 = 布局保护 → Bash 全拒 → 白名单）：命中 reject → `RequestPermissionResponse(outcome=DeniedOutcome(outcome="cancelled"))`，白名单 approve → `AllowedOutcome(outcome="selected", option_id=...)`（**2026-08-13 修正：acp.schema 无 SelectedOutcome；AllowedOutcome 必需 option_id（取 options 首项，缺则 pydantic ValidationError → 审批无效变 cancelled）**；ACP 协议 outcome ∈ {selected, cancelled}，无 rejected——09 审查 🔴-1；从 acp.schema 导入，壳类型导入失败 → dict 兜底）；否则 `await _orig(...)`。**沙箱根（plan 38，⚠️ 保留内嵌但 `_bash_sandbox_decide` 不再被 `_decide` 调用）**：`opts.workspaceRoot` 内嵌为 `_WORKSPACE_ROOT`（默认 env `OH_PROJECT_ROOT` ?? `process.cwd()`；`opts.fileOps`/`opts.dangerous` 可配，默认 `BASH_FILE_OPS`/`BASH_DANGEROUS`——规则数据单一事实源 = TS 常量，判定逻辑 `_bash_sandbox_decide` 由本函数生成镜像 TS `decideBashSandbox`）。**可开关**：env `APPROVAL_GATE_ENABLED`（默认 true；false = 恢复壳原生 auto-approve）。**幂等**（`_approval_gate_patched` 标记防重复叠加）；patch/判定失败记日志不阻断（门控 bug 不误伤正常工具）

**注入落地（plan 35 约束 3 已接线）**：service-manager 的 agent-server def 构建时同步生成 wrapper + patch 文件（`.mypi/service/agent-server-wrapper.py` + `approval-gate.patch.py`）——wrapper 先预加载 `openhands.sdk.agent.acp_agent`（ACPAgent 类定义）→ `exec` patch（三态门控立即生效）→ `runpy.run_module("openhands.agent_server", run_name="__main__")` 启动（等价 `python -m openhands.agent_server`，argv 透传）。`APPROVAL_GATE_ENABLED=false` → 不注入（原样 `-m` 启动）。不改 openhands-sdk 源码（monkey-patch 运行时覆盖）。

```typescript
import { decideApprovalGate, approvalGatePatchCode } from "./approval-gate.ts";

decideApprovalGate({ tool: "screen_window_move" });
// → { action: "approve" }（窗口移动类已移出布局保护（plan 37 spec 决策 5），按白名单秒批）
decideApprovalGate({ tool: "bash", args: "curl https://example.com" });
// → { action: "reject", reason: "…（bash-sandbox）" }（Bash 门控——plan 38 沙箱：仅 workspace 内文件读写 approve，非文件操作/workspace 外路径 reject）
decideApprovalGate({ tool: "screen_perceive", args: "target=screen" });
// → { action: "approve" }（白名单秒批）
decideApprovalGate({ tool: "read", args: "src/index.ts" });
// → { action: "pass" }（kimi 默认 approve 工具，本就不 ask）

approvalGatePatchCode(); // Python monkey-patch 代码字符串（service-manager agent-server def 注入落地）
```

## ACP 工具门控机制（完整适配说明——2026-08-12 集成验证沉淀，防再次曲解）

> **写作动机（2026-08-12 用户批评）**：深入 kimi 源码 6 个方向仍曲解机制——根因 = 测试方法错误（yolo 模式实验误判"kimi 不产 ask"）+ 探针不触发工具调用 + patch 字段提取 bug 掩盖真相。**本节是"从根本理解"的完整机制**，先读再改，勿重蹈。

### 1. ACP 审批链路（谁产 ask，谁裁决）

```
kimi acp-server（ACP server / agent 角色）              openhands agent-server（ACP client / 壳）
┌─────────────────────────────────────┐               ┌──────────────────────────────┐
│ agent-core-v2 引擎（klient facade）  │               │ ACP client SDK                │
│  ├ permissionGate（Agent scope）     │               │  └ router.py 自动路由          │
│  │  └ policy 链（mode 决定）         │               │     session/request_permission │
│  │    manual → fallback-ask → ask   │               │      → _OpenHandsACPBridge.    │
│  │    yolo   → yolo-mode-approve    │               │        request_permission()    │
│  │    auto   → auto-mode-approve    │               │        （approval-gate patch 点）│
│  └ AcpInteractionBridge             │               └──────────────┬───────────────┘
│     （interaction.request approval）│ ──session/request_permission──▶ ① 壳回调被调
│      ↓ wire 记录 approved           │ ◀──RequestPermissionResponse── ② 裁决返回
└─────────────────────────────────────┘               （DeniedOutcome(cancelled) = reject）
```

**关键（从根本理解）**：
- **mode 决定 kimi 是否产 ask**：`manual` → policy 链 `fallback-ask` 产 ask → 发 request_permission；`yolo` → `yolo-mode-approve` **直接 approve 不发**；`auto` → 同。**yolo 模式下壳回调永远不被调**——测试必须用 manual 模式！
- **kimi 的 mode 来源**：`~/.kimi-code/config.toml` `default_permission_mode`（**agent-core-v2 `agentLifecycleService.bindBootstrap` 读取应用**，`permissionModeOps` wire 模型初始 manual，`set_mode` 后置 configured 标记）。**不是** openhands 的 `acp_session_mode`（对 kimi unknown provider 无效）。
- **壳回调被调时**：`_OpenHandsACPBridge.request_permission(options, session_id, tool_call)` 收到 **ACP SDK `ToolCallUpdate` 对象**——字段 `title`（"Running: bash -c ..."）/`raw_input`（command）/`tool_call_id`/`status`，**无 `name`/`tool` 字段**！
- **approval-gate patch 的 `_tool_name`/`_layout_reject` 必须支持 title/raw_input 提取**（2026-08-12 修复）——否则提取空 → 判定 pass → 调原方法 auto-approve 放行（**初版 bug，集成验证才暴露**）。

### 2. 工具执行侧（Bash 在哪跑）

- **Bash 在 kimi 进程内执行**：openhands 壳 `create_terminal`/`terminal_output` 等 **`raise NotImplementedError("ACP server handles terminal operations")`**——壳未声明 terminal 能力，kimi 的 acpTerminalRunner 本地 spawn 执行。
- 壳**只能事后收事件**（`ToolCallStart/Progress` 转 `ACPToolCallEvent`）——**无法在执行前拦截工具本身**，唯一拦截点 = `request_permission` 回调（审批链）。

### 3. 注入路径验证表（终局，每项实证）

| 路径 | 结果 | 说明 |
|------|------|------|
| **config manual + 壳 approval-gate** | ✅ **可行** | manual 产 ask → 壳回调被调 → approval-gate reject Bash（铁证：`Tool "Bash" was not run because the approval request was cancelled.`） |
| config yolo + 壳 approval-gate | ❌ | yolo-mode-approve 直接 approve，kimi 不发 request_permission |
| session/new 注入 disabledTools | ❌ | `NewSessionRequest` 只处理 cwd/additionalDirs/mcpServers（server.ts:228） |
| 壳侧拦截工具事件 | ❌ | Bash 在 kimi 进程内执行，壳收事件是事后 |
| workspace agent 文件（disallowedTools） | ❌ | 发现但 ACP 会话不激活（无 profileName 选择，`--agent` 被忽略） |
| engine `disabledTools`（driveTurn 注入） | ❌ 不可行 | kimi.exe 打包二进制无注入点；ACP `PromptRequest` 无该字段 |

### 4. 验证方法论（防再次曲解源码）

- **先确认 mode**：任何审批实验前查 `~/.kimi-code/config.toml` 的 `default_permission_mode`——yolo 模式结果 ≠ manual 模式。
- **探针限制**：独立 spawn `kimi acp` 的探针 prompt 常 `end_turn` 不触发工具循环（缺 openhands 的 run 语义）——**真实链路用 openhands 壳建会话**。
- **patch 验证加 CALLED 日志**：`_hooked` 开头无条件记录调用——区分"回调被调但放行" vs "从未被调"（本次靠它定位）。
- **官方文档佐证**：[kimi acp 参考](https://www.kimi.com/code/docs/kimi-code-cli/reference/kimi-acp.html)——`session/request_permission` 标"是"（工具审批通道）；`session/set_mode` 标"是"；终端 reverse-RPC 标"否"（shell 本地执行）。
- **wire.jsonl 取证**：`~/.kimi-code/sessions/{wd}/.../agents/main/wire.jsonl`——`interaction.request`（产 ask）/`permission.record_approval_result`（裁决结果）/`permission.set_mode`（mode）是审批链铁证。

### 5. 部署注意（per-run 注入——主 agent 不受影响）

- **推荐：per-run 会话级注入**——openhands 建大脑/小脑会话传 `sessionMode: "default"`（ACP modeId → permission manual）——**主 agent 独立会话不传，保持 yolo**，无需改全局 config（2026-08-12 端到端验证：yolo config 下注入仍生效）
- **备选：全局 config manual**——`default_permission_mode = "manual"`（用户级）影响所有 kimi 会话（含主 agent，需 /yolo 覆盖）——仅当 ACP 会话无法传 sessionMode 时用
- **注入链**：openhands `acp_session_mode`（transport sessionMode）→ `set_session_mode('default')`（acp_agent.py:2919，kimi unknown provider 时显式传才生效）→ kimi `setMode('default')` → `setPermission(manual)`
- config 变更需**重启 kimi 进程**生效（acp-server 启动时读 config）。

### 6. per-run 注入接口链（关键接口信息——2026-08-12 源码取证 + 端到端验证）

> **核心结论**：Bash 门控（per-run manual）的完整接口链——**openhands 侧传 `sessionMode: "default"`（ACP modeId）→ kimi 侧映射 permission manual**。主 agent 独立会话不传保持 yolo。

```
openhands（本项目）                          kimi acp-server（被管 agent）
┌───────────────────────────────┐          ┌──────────────────────────────────┐
│ transport-openhands.ts        │          │ session.ts setMode(id)           │
│  sessionNew({agent:{          │          │  const {plan, permission} =      │
│    sessionMode: "default"}})  │  ACP      │    acpModeToToggles(id)          │
│  → agent_settings: {          │ ────────▶ │  await agent.setPermission(      │
│      acp_session_mode: "default"}│       │    permission)  ← permission=manual│
└───────────────┬───────────────┘          └──────────────────────────────────┘
                │ openhands ACPAgent（壳）
                │  acp_agent.py:2919
                │  mode_id = self.acp_session_mode or (...)
                │  if mode_id is not None:
                │    await conn.set_session_mode(mode_id, session_id)
                └───────────────────────────────┐
                                               │ session/set_mode('default')
                                               ▼
                                          kimi setMode('default')
                                          → acpModeToToggles('default').permission = 'manual'
                                          → 产 ask → request_permission → 壳 approval-gate
```

**接口签名**：

| 层 | 接口 | 签名/字段 | 关键点 |
|----|------|----------|--------|
| 本项目 transport | `sessionNew` | `opts.agent?.sessionMode?: string` | 透传 `agent_settings.acp_session_mode`（transport-openhands.ts:85/103） |
| 本项目消费方 | openhands-mcp goal/lifecycle | `--mode` flag → `sessionMode` | goal.ts:46 / lifecycle.ts:31 已有透传先例 |
| openhands 壳 | `ACPAgent` `acp_session_mode` | `str \| None`（acp_agent.py:1534） | **kimi 是 unknown provider → `mode_id = self.acp_session_mode`（显式传才生效，否则 None 跳过 set_session_mode）**（acp_agent.py:2915-2919） |
| ACP 协议 | `session/set_mode` | `{modeId}` | 官方稳定方法（标"是"）——`modeId ∈ {default, plan, auto, yolo}`，**无 manual**（manual 是 permission 语义非 modeId） |
| kimi acp-server | `AcpSession.setMode` | `id: AcpModeId`（session.ts:1103） | `acpModeToToggles(id).permission`（modes.ts）：default→manual / auto→auto / yolo→yolo |
| kimi engine | `setPermission(mode)` | `mode: manual\|auto\|yolo` | `agentLifecycleService`/`permissionMode` wire 模型（permissionModeOps.ts 初始 manual） |

**⚠️ 关键坑（2026-08-12 实证）**：
- **传 `sessionMode: "manual"` 会失败**——ACP modeId 无 manual（kimi `Unknown modeId: manual`），必须传 `"default"`（映射 permission manual）。之前"sessionMode 无效"实验是传错值
- **openhands 对 kimi 不自动传 mode**——kimi 是 unknown provider（`detect_acp_provider_by_agent_name` 返回 None）→ `mode_id = None` → 跳过 `set_session_mode`。**必须显式传 `sessionMode`**（transport 已支持，消费方接线即可）
- **`session/set_config_option({configId:'mode'})` 等价**（server.ts:458-462 同一 setMode 分发）——ACP 客户端两种方式都可触发

**待接线消费方**（让 Bash 门控在生产生效）：
- `e2e-mcp.ts` `e2e_spawn`（建大脑会话）→ `sessionNew({agent: {sessionMode: "default"}})`——**已接线（plan 53 Step 15：e2e-mcp.ts:324 `sessionMode: "default"`）**
- ~~`brain-link` `cu_run`（建小脑会话）~~ ——**已删（plan 53 Step 15：小脑确定性执行，cu_run 随 7 个生命周期工具移除，无小脑会话创建路径）**
- openhands-mcp goal/lifecycle 已有 `--mode` flag 透传——默认值补 `"default"` 或由调用方传

## 壳侧约束下发（shell-guardrail，self-discipline 延续）

> **⚠️ 已归档 2026-08-09**：ACP 形态不消费壳确认链（🔴-1）——大脑会话 = agent_kind:"acp"（kimi 子进程），built-in 工具在子进程内执行，壳拦不住，**对 ACP 形态零效果**。无消费方，代码移 `project_develop_docs/archive/shell-guardrail-2026-08-09/`（e2e_spawn 集成点已移除）。本节约为**双形态文档结论**保留作参考：ACP 形态无效（本模块）/ 壳 sdk 类型有效（`ITransport.post` 桥保留，未来 ACP hook 可能复用）。

**定位**：端到端闭环中，大脑 built-in 工具（bash/read/write）**工具面白名单管不到**（白名单只约束自定义 MCP）——唯一约束路径 = 壳（agent-server）的 **permission 层**。本模块经壳 REST 端点设置 `confirmation_policy` + `security_analyzer`，把约束下发到大脑会话。审批语义归壳 confirmation 链（非主 agent），主 agent 只观测（参考源 = MYPI_REF）。

**⚠️ 实测边界（🔴-1）**：配置可真实下发写入壳状态（kind 判别 + high_patterns 实测成功），但 **ACP 会话不消费壳确认链**——大脑会话 = agent_kind:"acp"（kimi 子进程），built-in 工具在子进程内执行，壳拦不住（acp_agent.py grep confirmation_policy 零命中 + request_permission auto-approve）。**对 ACP 形态零效果**；约束 built-in 端到端生效需改壳或走 kimi ACP 侧（见 spec 待办）。本模块定位 = 配置器（REST 下发正确、写入可查）。

**壳侧格式（取证 openhands-sdk，不 fork SDK）**：
- `POST /api/conversations/{id}/confirmation_policy`，body `{ policy: { kind: "ConfirmRisky", threshold, confirm_unknown } }`——kind = DiscriminatedUnion 判别字段（壳已加载类名 `ConfirmRisky`）；threshold 为 SecurityRisk 枚举值 LOW/MEDIUM/HIGH（壳 validator 拒绝 UNKNOWN）
- `POST /api/conversations/{id}/security_analyzer`，body `{ security_analyzer: { kind: "PatternSecurityAnalyzer", high_patterns } }`——**壳已注册 PatternSecurityAnalyzer**（defense_in_depth/pattern.py，确定性签名扫描，无需 LLM 凭据，实测下发成功）；`high_patterns` 为 `[regex, description, detector_id]` tuple 数组，**替换语义**——必须含壳默认 10 条高危模式（rm -rf/sudo rm/mkfs 等）+ 布局保护 1 条（SHELL_DEFAULT_HIGH_PATTERNS + LAYOUT_GUARD_PATTERNS，共 11 条）

**机制**：
- `buildShellGuardrailConfig(opts)` —— 纯函数组装壳侧配置：默认 threshold `HIGH` + confirm_unknown `true`（保守）；high_patterns = 壳默认 10 + 布局 1（`DEFAULT_LAYOUT_GUARD_PATTERNS`）
- `configureShellGuardrail(client, conversationId, opts)` —— POST 两个端点；`client.post` 由消费方注入（mock 可测；真实 = `OpenHandsClient.post` 透传 `OpenHandsTransport.request`）；enabled 开关 env `SHELL_GUARDRAIL_ENABLED`（默认 true，`"false"` 跳过返回 `configured:false`）；**配置失败抛 `ERR_SHELL_GUARDRAIL_CONFIG`（不静默）**
- ~~集成（e2e-mcp 的 e2e_spawn）~~ **已移除（2026-08-09 归档）**——ACP 形态不消费壳确认链，下发无意义；原语义为"建大脑会话成功后自动下发；**失败记日志不阻断 spawn**（大脑会话已建，约束尽力而为——避免配置失败导致整个闭环起不来）"

```typescript
const res = await configureShellGuardrail(client, sessionId);
// res = { configured: true, policy: "ConfirmRisky:HIGH" }
// 下发 security_analyzer: { kind: "PatternSecurityAnalyzer", high_patterns: DEFAULT_LAYOUT_GUARD_PATTERNS }（11 条）
```

## 领域设计（placement tree——design.md §7 格式）

> 归属：openhands-client = **agent 消费层**（术语表：消费壳接口 + 状态翻译 + **审批决策**）。Scope 归属见下节；本树回答"谁用我、我暴露什么、我依赖谁"。

```text
domain: `openhands-client`（agent 消费层——门面 + 状态机 + 审批决策，owning scope: App 进程）
├─ serves（谁用我——how they reach me）
│   ├─ (MCP)  openhands-tools   @App  — 工具面（brain-link cu_* / e2e-mcp e2e_*）经门面调壳 API
│   ├─ (CLI)  openhands-mcp     @App  — 控制面（goal/run 等命令，经门面 + HTTP 服务）
│   └─ (WS/REST) 前端观测页     @App  — brain-dashboard 薄转发壳 REST（同门面，非独立通道）
├─ exposes（接口/端点，按 scope）
│   ├─ App: OpenHandsClient 工厂（createOpenHandsClient）— 门面：run/resume/…/goalStart + sessionOps
│   ├─ App: approval-gate（decideApprovalGate + approvalGatePatchCode）— 审批决策（Bash 全拒/白名单/布局保护）
│   └─ App: trace-recorder / StateStore / FactLog — 事件 + 状态持久化（.mypi/openhands）
└─ depends（我依赖谁——calling style）
    ├─ 壳 agent-server（openhands-sdk）@App  direct  — 外部引用（REST/WS，经 ITransport 封装）
    ├─ openhands-mcp / openhands-tools   @App  direct  — 消费方（门面反向不 import，ESM 环消除）
    └─ kimi acp 子进程（大脑/小脑）      @Session direct — 被管会话（经壳 ACP 通道，approval-gate 门控）
```

**模块间接线（谁连谁，集成测试前必读）**：

```text
大脑/小脑（kimi acp 子进程）
  ├─ 调工具 → kimi 权限门（manual → ask）→ 壳 ACP request_permission
  │     └─ approval-gate monkey-patch 拦截（agent-server 进程内裁决）：
  │           Bash → 无条件 reject / screen_* 白名单 → approve / 其他 → 放行
  ├─ 工具执行 → 壳 REST/WS → openhands-client 门面（事件流上抛 → trace-recorder 落盘）
  └─ 复盘写点 → cu_save_*（openhands-tools）→ .mypi/goal_memory/（命令内固定路径，plan 40）

主 agent / 控制面（openhands-mcp）
  └─ goal/run 命令 → openhands-client 门面 → 壳 agent-server（:8000）

观测（brain-dashboard）
  └─ 壳会话事件 API → .mypi/traces/events/（原始事件落盘，trace CLI 离线读）
```

## Scope 归属（2026-08-08 定位修正）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例 | **call 级** | 状态机快照（engine.state），每次工具调用新建/恢复，用完即弃 |
| ToolStateTracker | **call 级** | 判定中间状态（no_progress 计数），随一次 run |
| 工具状态文件（ToolStateStore） | **Agent 级** | keyed by 工具名，跨 session 存活（模式 = goal_memory） |
| ITransport 连接 | **App**（复用） | 无状态连接，消费方工厂持有单例注入 |
| ApprovalPolicy / Factory | **App** | ⚠️ 已归档（plan 36）（plan 36：无状态配置/纯行为，零消费方） |
| GuardrailAnalyzer | **call 级** | ⚠️ 已归档（plan 36）（plan 36：动作历史窗口上下文，跨会话复用需 resetHistory） |

## 依赖方向

门面 index.ts 只 re-export 核心（无 cli/serve/tool-service 反向引用，ESM 环消除）；基础层（types/state/fact-log/...）只依赖 types.ts；适配层不依赖消费方（判定经事件流上移）。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-client.md`
- 设计：`project_develop_docs/designs/openhands-client.md`
- 实施：`project_develop_docs/plans/03-openhands-locator-fix.md`
- 前序骨架：`project_develop_docs/plans/archive/openhands-client/02-openhands-client-core.md`（02 已归档）
- 全量模块（serve/CLI/cu_*/e2e_*/screen 工具服务）：参考源 = MYPI_REF，后续阶段按需移植

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandsclient-reviewer`（whenToUse 自动选）
- 文档/流程 → `openhandsclient-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- `agent-7`（2026-08-08，03-openhands-locator-fix 代码/spec 对照审查）——**审查一律 new 实例**（读 `openhandsclient-reviewer` 注入知识，不 resume——resume 实例带"审过"预设对抗衰减，2026-08-09 拍板）；实例 id 仅供追溯，03 发现已固化在 agent 文件"已知坑"节
