# 研究报告：openhands-sdk agent runtime 适配——受控 subagent 的最佳实践参考

> 创建日期: 2026-08-10 22:10
> 场景: 本项目（my_tiny_agent）想用自己的 agent runtime（src/agent.ts）做受控 subagent（coder/judge），以完全控制工具面/文件访问权限（kimi 原生 subagent 无法限制文件访问——见 `research/2026-08-10-2200-kimi-coder-doc-modification.md`）。openhands-sdk 是"原生适配 openhand 业务的 agent runtime"范例，本报告研究其 agent 抽象/工具面控制/审批机制，为受控 subagent 提供实现参考。

## 结论先行

**openhands-sdk 证明"程序化驱动 + 受控"的 agent 与"原生适配外部 runtime"是同一抽象的两个实例**，都落在一个契约上：

```
AgentBase（无状态配置体：llm/tools/system_prompt）
  + step()（单步原语：LLM → 工具 → 状态更新）
  + Conversation（状态机/事件流/审批持有者）
```

本项目 `src/agent.ts` 的 React Loop 与 openhands `Agent.step()` 单轮逻辑**同构**，差异只在"谁持有状态、谁驱动循环"——把 run loop 外提 + 状态外置即可获得 openhands 的确认/暂停/恢复能力。**受控 subagent 路径明确**：本项目已有两块拼图（`executeSubagent` 工具白名单 + `ApprovalPolicy` 审批决策器），缺的是接线。

## openhands-sdk 架构（源码证据）

> 源码 = OpenHands Software Agent SDK（用户本地克隆 `~` 下；报告内写相对路径）

### 1. agent 抽象与驱动（无状态 Agent + 会话层持有状态）

- `openhands-sdk/openhands/sdk/agent/base.py:97` `AgentBase`——文档自述 **"Agents are stateless and should be fully defined by their configuration"**
- 核心字段：`llm` / `tools: list[Tool]` / `filter_tools_regex` / `include_default_tools`（默认白名单，可置空）/ `system_prompt` / `condenser`（上下文压缩）/ `critic`
- `step()`（base.py:625-646）是抽象单步原语：LLM 调用 → 执行工具 → 更新 state → 完成置 FINISHED，否则 **"return，由 Conversation 踢出下一步"**（agent 不自转）
- 驱动循环在 `LocalConversation.run()`（`conversation/impl/local_conversation.py:1808-1981`）：`while True` → 状态检查（PAUSED/STUCK/FINISHED/stop-hook）→ `self.agent.step(...)` → 迭代/预算上限
- 状态机：`ConversationExecutionStatus`（IDLE/RUNNING/PAUSED/STUCK/FINISHED/ERROR/WAITING_FOR_CONFIRMATION）

### 2. 工具面注入/限制（工具集合裁剪层）

| 机制 | 位置 | 说明 |
|---|---|---|
| 构造时工具列表 | `base.py:121-132` | `tools=[Tool(name=...)]` 显式声明 |
| 默认工具开关 | `base.py:156-166` | `include_default_tools=[]` 可全禁用 |
| 正则过滤 | `base.py:149-155, 560-563` | `filter_tools_regex` 按名过滤（含 MCP 工具） |
| subagent 声明式白名单 | `subagent/schema.py:212-214` | `AgentDefinition.tools: list[str]`——声明式"该 agent 允许哪些工具" |
| 会话恢复校验 | `base.py:666-732` | 工具**只许增不许删**，否则拒绝恢复（防 LLM 上下文引用已删工具） |

**路径边界注意**：`FileEditor.validate_path`（`openhands-tools/openhands/tools/file_editor/editor.py:626-648`）只校验绝对路径 + 文件存在性，**无 workspace 边界检查**——文件工具本身不拦越界；真正的文件访问边界在 agent-server 的 Docker/K8s 沙箱 + 审批层（不是工具层）。

### 3. 权限/审批机制（三层）

1. **风险分析**：`SecurityAnalyzerBase.security_risk(action) → SecurityRisk`（`security/analyzer.py:15-39`；UNKNOWN/LOW/MEDIUM/HIGH）
2. **确认策略**：`ConfirmationPolicyBase.should_confirm(risk)`（`security/confirmation_policy.py:9-24`），实现 AlwaysConfirm / NeverConfirm / ConfirmRisky
3. **事件拦截（hook）**：`PreToolUse` hook 阻断 → `state.block_action(action_id, reason)`（`hooks/conversation_hooks.py:126-176`）→ 执行前 `pop_blocked_action` → 发射 `UserRejectObservation`（agent.py:306-315）→ **LLM 收到拒绝原因可自行纠正**

**确认模式闭环**（程序化审批范本）：`_handle_tool_calls` → `_requires_user_confirmation`（agent.py:992-1033：risk → policy.should_confirm → 需确认则置 `WAITING_FOR_CONFIRMATION` 且**不执行**）→ run loop 检测到 break → 外部程序再调 `run()` = 隐式批准 / `reject_pending_actions()` 拒绝。

### 4. "原生适配"适配器模式（核心范例）

**`ACPAgent`**（`agent/acp_agent.py:1500`）= 把外部 agent runtime 适配进 OpenHands 会话体系的标准适配器：
- 与普通 `Agent` **平级的 `AgentBase` 子类**——llm 用 dummy、tools 置空、include_default_tools 置空——**全部工具面交给外部 runtime**
- `_start_acp_server`（acp_agent.py:2550）拉起外部 ACP 子进程（JSON-RPC over stdio），`cwd = workspace.working_dir`，会话 id 持久化 → 重启 resume
- `_OpenHandsACPBridge`（acp_agent.py:1041）把 ACP 事件（session_update/tool_call/request_permission）翻译成 OpenHands 事件流
- 能力标记：`supports_openhands_tools=False` / `agent_kind="acp"`——会话层靠 flag 决定不注入 OpenHands 工具（base.py:952-960：ACP 服务器管理自己的工具集）
- 用法一行接入：`ACPAgent(acp_command=["npx","-y","@agentclientprotocol/claude-agent-acp"])`

**subagent 模式**（`openhands-tools/openhands/tools/delegate/impl.py`）：`register_agent` 注册类型 → 工厂创建 sub-agent → **共享父 workspace**（impl.py:170）→ **继承父 confirmation policy**（impl.py:235-241）→ 并行线程运行。

## 与本项目的映射

### 本项目现状（已确认）

| 组件 | 现状 |
|---|---|
| `src/agent.ts:13` `Agent` | React Loop，`run(userInput)` 自驱动到结束，状态在 Agent 内部（messages 数组），**轮间无外部介入点** |
| `src/subagent-runtime/index.ts:29-86` `executeSubagent` | **已实现工具面白名单**（profile.tools 过滤 ToolRegistry，index.ts:48-55） |
| `src/openhands-client/approval.ts:22-62` `ApprovalPolicy` | **已实现审批决策器**（approve_always → guardrail escalate → reject）——但服务于 kimi agent server 会话，未接 `src/agent.ts` 执行链 |
| `src/openhands-client/run-subagent.ts` `runSubagent` | kimi 会话 spawn/resume + 任务书 + 轮询骨架（状态机 8 态） |

### 关键差异（自研 runtime 做受控 subagent 的缺口）

| 维度 | openhands-sdk | 本项目 src/agent.ts |
|---|---|---|
| 状态归属 | Conversation 持有，Agent 无状态 | Agent 内部自持 |
| 驱动 | run loop 在 Conversation，step() 可中断 | run() 自驱动，轮间无介入点 |
| 确认/暂停 | WAITING_FOR_CONFIRMATION 停轮 → 外部批准/恢复 | 无（只能创建时裁剪工具面） |
| 审批 | policy + analyzer + hook 三层 | 有 ApprovalPolicy 未接执行链 |
| subagent | 独立会话 + 继承父策略 | 临时实例 + 创建时白名单 |

### 可借鉴点（映射到本项目）

1. **step() 单步 + 外部 run loop**：`Agent.run()` 拆成 step()（单轮），状态移到会话层——每轮之间可插审批/暂停/预算检查（"运行中审批"的最小改造）
2. **WAITING_FOR_CONFIRMATION 协议**：`ApprovalPolicy.decide()` 返回值 approve_always/escalate/reject 直接映射到"续跑/escalate/注入拒绝观测"
3. **block_action 机制**：工具执行前检查 blockedActions map，拒绝结果以 tool_result 形式回灌 LLM（含原因）
4. **subagent 继承父审批策略**：本项目 profile 应继承/覆盖主 agent 的 approval policy，而非各自独立
5. **AgentDefinition 声明式**：`ResolvedProfile` 可补 `permission_mode`（always_confirm/never_confirm/confirm_risky）字段
6. **工具只增不减的会话恢复校验**：resume 会话时工具面裁剪会破坏 LLM 上下文，值得同样校验

## 结论 / 与本项目的相关性

### 结论

1. **受控 subagent 可行且路径明确**：openhands-sdk 证明"程序化驱动 + 工具裁剪 + 运行中审批"是成熟的 agent 抽象；本项目 src/agent.ts 与其同构，改造 = 把 run loop 外提 + 状态外置 + 审批接线
2. **工具面控制分两层**：openhands-sdk 在"工具集合裁剪"（构造时白名单）层控制，文件路径边界靠沙箱 + 审批（不在工具层）——本项目 `executeSubagent` 已有工具裁剪层，审批层有 `ApprovalPolicy` 待接线
3. **ACPAgent 是"适配外部 runtime"的通用模式**：本项目若用自研 agent runtime 做 subagent，可走"runtime 作为 ACP 子进程被 agent-server 托管"（桥事件 + 能力 flag）或"直接进程内 executeSubagent"两条路——前者复用 openhands-client 状态机，后者更轻

### 落地建议（roadmap）

1. **近期（不依赖大改造）**：坑 2 落地——委托任务书边界条款 + 验收文件类型检查（kimi 原生 coder 无法限制，先靠流程兜底）
2. **中期（受控 subagent v1）**：`src/agent.ts` 拆 step() 单步原语 + 状态外置，接 `ApprovalPolicy` 到执行链（审批接线）；`executeSubagent` 支持 permission_mode 声明式配置
3. **远期（原生受控 coder/judge）**：本项目 agent runtime 作为受控 subagent 运行时（工具面完全本项目定义）替代 kimi 原生 subagent——judge 只给 trace 工具、coder 给代码白名单工具，文件访问从工具面根治；参考 openhands-sdk 的 AgentBase+Conversation 契约与 ACPAgent 适配器
4. **judge CLI 现状保留**：judge 依赖原生 kimi subagent 机制（无需文件权限，仅 trace 证据判卷）——在原生受控 runtime 落地前，judge CLI 有存在必要（用户拍板）

## 未确认项

- agent-server 沙箱（Docker/K8s）隔离实现细节未逐文件读（"文件边界靠沙箱"为推断）
- 本项目 openhands-client（对接 kimi ACP v1）与 openhands-sdk（自家 Conversation）是两套独立实现，未逐行对照
- `llm_analyzer.py`/`toolshield_llm_analyzer.py`/`defense_in_depth/` 判定逻辑未展开
