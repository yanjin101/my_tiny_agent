# kimi code 三种权限等级（yolo / manual / auto）拦截机制研究

> 创建日期: 2026-08-09 19:23
> 场景: 端到端闭环约束大脑 built-in 工具（bash/read）需走 kimi ACP 侧权限——先摸清 kimi code 三种权限等级的拦截机制（yolo/manual/auto 区分 + 审批触发 + ACP 可达性），判断"临时 kimi 实例权限临时定义"（不改用户 config）是否可行。源码：本地 kimi code（`~/.agents/../agent/kimi-code` 参考路径，实际以 MYPI_REF 标注方式定位——本报告引用相对包路径，不硬编码盘符）。

## 摘要

kimi code 的权限拦截 = **每个工具执行前**（built-in + MCP 统一）走 `AgentPermissionGate`（12 策略链 first-wins）→ ask/approve/deny 三态。三种模式（manual/auto/yolo）是**权限判定链中兜底策略的位置差异**，不是"全放行/全问"。**manual 下 built-in Bash 落 fallback-ask → 触发 ACP request_permission 审批**——这是约束 built-in 且不改用户 config 的最简路径（会话级 set_mode，临时 kimi 实例权限临时定义）。

## 三种模式的定义与区分

**引擎侧类型**：`PermissionMode = 'manual' | 'yolo' | 'auto'`（agent-core-v2 `agent/permissionPolicy/types.ts:6`）

**ACP 侧四模式语义**（acp-server `src/modes.ts:22-43` 官方描述）：
- `default` → "Manual approvals; tools execute normally."（映射 permission=`manual`）
- `plan` → "Read-only planning; no tool execution."（permission 仍 `manual`）
- `auto` → "Auto-approve safe operations."
- `yolo` → "Auto-approve everything."

**引擎侧实际语义（从策略链序反推，见下节）**：

| 模式 | 兜底策略 | 兜底链位 | 兜底前仍生效的拦截 |
|------|---------|---------|------------------|
| `manual` | fallback-ask（无条件） | 第 12 位 | 全部 1-11 位 |
| `auto` | auto-mode-approve | 第 3 位 | 1（AskUserQuestion deny）、2（用户 deny 规则） |
| `yolo` | yolo-mode-approve | 第 9 位 | 1、2、4-8（session 历史、用户 ask/allow 规则、敏感文件、git 控制路径） |

**三个反直觉纠正**：
1. **yolo ≠ 全放行**——`YoloModeApprove` 只第 9 位，其前第 4-8 位（session 审批历史、用户 ask/allow 规则、**敏感文件 ask**、git 控制路径 ask）在 yolo 下依然生效——敏感文件访问在 yolo 下照样弹审批
2. **manual ≠ 全 ask**——第 10 位 `default-tool-approve` 对 24 个只读/白名单工具（Read/Grep/Glob/WebSearch/FetchURL/AskUserQuestion/Skill 等）直接 approve；第 11 位 git-cwd-write-approve 对 git 工作区内 Write/Edit approve。manual 只对**其余工具**（如 Bash）ask
3. **auto 比 yolo 更激进**——auto 兜底第 3 位（短路径更多），yolo 第 9 位；auto 独有 AskUserQuestion deny（第 1 位）

**三种模式拦截项明细对比**（逐拦截项是否生效——"激进"= 放行更多、拦截更少）：

| 拦截项（链位） | manual | auto | yolo |
|---------------|--------|------|------|
| AskUserQuestion deny（1） | ❌ 不适用 | ✅ 生效 | ❌ 不适用 |
| 用户 deny 规则（2） | ✅ 生效 | ✅ 生效 | ✅ 生效 |
| auto 兜底 approve（3） | ❌ 跳过 | ✅ **兜底放行（短路 4-12）** | ❌ 跳过 |
| session 审批历史 approve（4） | ✅ 生效 | ⚠️ 不可达 | ✅ 生效 |
| 用户 ask 规则（5） | ✅ 生效 | ⚠️ 不可达 | ✅ 生效 |
| 用户 allow 规则（6） | ✅ 生效 | ⚠️ 不可达 | ✅ 生效 |
| **敏感文件 ask（7）** | ✅ 生效（弹审批） | ⚠️ **不可达（直接放行）** | ✅ 生效（弹审批） |
| **git 控制路径 ask（8）** | ✅ 生效（弹审批） | ⚠️ **不可达（直接放行）** | ✅ 生效（弹审批） |
| yolo 兜底 approve（9） | ❌ 跳过 | ❌ 不可达 | ✅ **兜底放行（短路 10-12）** |
| 24 白名单工具 approve（10） | ✅ 生效 | ⚠️ 不可达 | ⚠️ 不可达 |
| git 写入 approve（11） | ✅ 生效 | ⚠️ 不可达 | ⚠️ 不可达 |
| fallback-ask（12） | ✅ **兜底 ask（弹审批）** | ⚠️ 不可达 | ⚠️ 不可达 |

**结论**：
- **manual**：拦截面最全（1-11 全生效），白名单外工具（Bash）落 fallback-ask 弹审批——**约束 built-in 的正确模式**
- **auto**：兜底第 3 位——敏感文件/git 控制路径/用户 ask 规则**全短路不弹审批**，放行面最大（最激进）
- **yolo**：兜底第 9 位——敏感文件/git 控制路径/用户规则**仍生效弹审批**，比 auto 保守
- **约束 built-in（弹审批）优先级：manual > yolo > auto**（auto 反而最不适合约束）

## 权限判定链（12 策略，顺序即优先级）

`permissionPolicyService.ts:45-58` 定义数组，`evaluate`（:61-69）**first-wins**——第一个返回非 undefined 的策略终结判定：

```mermaid
graph TD
    E[工具执行前 BeforeToolExecuteEvent] --> G[AgentPermissionGate.adjudicate]
    G --> P[permissionPolicyService.evaluate 12 策略链 first-wins]
    P -->|1 auto-mode-ask-user-question-deny| D1[deny AskUserQuestion in auto]
    P -->|2 user-configured-deny| D2[deny 用户 deny 规则]
    P -->|3 auto-mode-approve| A1[approve in auto]
    P -->|4 session-approval-history| A2[approve 会话已批]
    P -->|5 user-configured-ask| K1[ask 用户 ask 规则]
    P -->|6 user-configured-allow| A3[approve 用户 allow 规则]
    P -->|7 sensitive-file-access-ask| K2[ask 敏感文件]
    P -->|8 git-control-path-access-ask| K3[ask git 控制路径]
    P -->|9 yolo-mode-approve| A4[approve in yolo]
    P -->|10 default-tool-approve| A5[approve 24 白名单工具]
    P -->|11 git-cwd-write-approve| A6[approve git 内 Write/Edit]
    P -->|12 fallback-ask| K4[ask 兜底]
    K1 -->|requestToolApproval| AP[审批弹窗]
    K2 -->|requestToolApproval| AP
    K3 -->|requestToolApproval| AP
    K4 -->|requestToolApproval| AP
    AP -->|ACP request_permission 桥| CL[客户端审批]
```

**策略明细**（引用源码）：

| # | 策略 | 命中条件 | 返回 | 来源 |
|---|------|---------|------|------|
| 1 | auto-mode-ask-user-question-deny | mode=auto 且 tool=AskUserQuestion | deny | `policies/auto-mode-ask-user-question-deny.ts:16-22` |
| 2 | user-configured-deny | 用户 rules（scope∈turn-override/project/user）deny 匹配 | deny | `user-configured-rule.ts:27-32` |
| 3 | auto-mode-approve | mode=auto | approve | `policies/auto-mode-approve.ts:14-16` |
| 4 | session-approval-history | sessionApprovalRulePatterns 任一匹配 | approve | `policies/session-approval-history.ts:16-39` |
| 5 | user-configured-ask | 用户 rules ask 匹配 | ask | `user-configured-rule.ts:33` |
| 6 | user-configured-allow | 用户 rules allow 匹配 | approve | `user-configured-rule.ts:34` |
| 7 | sensitive-file-access-ask | accesses 含敏感文件 | ask | `policies/sensitive-file-access-ask.ts:12-15` |
| 8 | git-control-path-access-ask | accesses 含 .git 路径组件 | ask | `policies/git-control-path-access-ask.ts:27-47` |
| 9 | yolo-mode-approve | mode=yolo | approve | `policies/yolo-mode-approve.ts:14-16` |
| 10 | default-tool-approve | tool∈24 白名单 | approve | `policies/default-tool-approve.ts:35-39` |
| 11 | git-cwd-write-approve | tool∈{Write,Edit} + git worktree 内 | approve | `policies/git-cwd-write-approve.ts:24-51` |
| 12 | fallback-ask | **无条件** | ask | `policies/fallback-ask.ts:9-11` |

规则匹配机制：`permissionRules/matchesRule.ts:32-83`——pattern 支持纯工具名（`Bash`）或 `Tool(arg-pattern)`（如 `Bash(rm *)`），工具名 picomatch，arg 部分委托工具执行回调（:80-82）。规则结构 `permissionRules/permissionRules.ts:17-22`（decision/scope/pattern/reason）。

## 审批触发路径（工具执行前）

**统一拦截面**：所有工具（built-in + MCP）执行前走 `toolExecutorService.ts:424-429` `fireBeforeExecute` → `decision.veto` 则不执行。**未见 built-in/MCP 分支**——统一过此闸（推断成立度高）。

**AgentPermissionGate.adjudicate 流程**（`permissionGateService.ts:43,53-78`，`onBeforeExecuteTool` veto listener）：
1. `policyService.evaluate(event)` → 12 策略链得 `{policyName, result}`
2. 记 telemetry `permission_policy_decision`
3. `ask` → `event.waitUntil(() => toolApproval.requestToolApproval(event, result, policyName))`（:67）——waitUntil 冷启动：无其他 listener veto/allow 时才真正发起审批往返
4. `approve` → `event.pass(executionMetadata)`（:71）
5. `deny` → `resolvePermissionResolution` → `event.veto`（:74-77）

**ask 落地**（`agent/toolApproval/toolApprovalService.ts:102-217`）：
- 构建 approvalRequest（:116-124）→ `tryApprovalService()`（:244-252）
- **无 broker → 静默 auto-approve**（:133-134 关键兜底！）
- 有 broker → publish `permission.approval.requested`（:136）→ `SessionApprovalService.request`（approvalService.ts:24-31）park 到 interaction kernel
- **ACP 桥**：`AcpInteractionBridge` 监听 `interactions.changed`（acp-server `interaction-bridge.ts:61`）→ 每个 pending approval 调 `conn.requestPermission({sessionId, options, toolCall})`（:142-146）→ ACP 客户端弹审批 → 响应经 `session.interactions.respond`（:96-97）解锁
- 响应：approved → 放行（:213）；rejected/cancelled → veto（:214-216）；approved+scope:session → 记 sessionApprovalRule（:172-175）供链第 4 位复用

```mermaid
sequenceDiagram
    participant T as 工具执行
    participant G as AgentPermissionGate
    participant P as 12 策略链
    participant S as SessionApprovalService
    participant B as AcpInteractionBridge
    participant C as ACP 客户端

    T->>G: fireBeforeExecute(工具)
    G->>P: evaluate → ask/approve/deny
    alt ask
        P-->>G: ask
        G->>S: requestToolApproval
        S->>B: interactions.changed (pending approval)
        B->>C: session/request_permission
        C-->>B: RequestPermissionResponse
        B-->>S: respond(id, decision)
        S-->>G: approved → 放行 / rejected → veto
    else approve
        P-->>G: approve
        G-->>T: pass (执行)
    else deny
        P-->>G: deny
        G-->>T: veto (不执行)
    end
```

## ACP 机制面（壳→大脑提醒通道——补充调研）

> 补充调研（2026-08-09 深夜，用户质疑"kimi 不消费 ext_notification 你确定吗"后深挖）：约束 built-in 的目标从"拦截"转向"提醒 + 决策权在大脑"后，需要"壳 → 大脑"的**主动消息通道**。本节约 agent-server 的 ACP 机制面（client→server 方向）。

### 壳（client）→ 大脑（kimi server）的全部通道

ACP 协议双向：壳是 Client（实现 `request_permission`/`session_update` 等接收），大脑是 Agent server（暴露 `prompt`/`cancel`/`ext_notification` 等）。壳主动调大脑的通道：

| 通道 | ACP 协议 | kimi 实现 | 能否"提醒" |
|------|---------|----------|-----------|
| **`session/prompt`**（发消息） | ✅ | ✅（`session.ts:100` busy 时 QUEUED） | 能发消息，但**完整 turn 语义**（触发新一轮处理，打断执行流） |
| **`session/cancel`**（打断） | ✅ | ✅（`acp_agent.py:3051/3160` 壳调用） | 只打断，不携带提醒 |
| **`ext_notification`**（扩展通知，单向无响应） | ✅ 协议定义（`interfaces.py:143/245`） | ⚠️ **两种实现均不支持**（见下） | 协议是"轻量提醒"的天然形态，但 kimi 未实现 |
| **`ext_method`**（扩展方法，请求-响应） | ✅ 协议定义 | ⚠️ 同上 | 同上 |
| **`session/set_mode` / set_config_option** | ✅ | ✅ | 只改模式，不提醒 |
| **`promptService.inject`**（kimi 内部注入消息） | ❌ 协议无 | ✅ 内部机制（`agent/prompt/promptService.ts:171`，cron/contextInjector/shellCommand 用） | **ACP 不可达**（如 permission.rules.add——kimi 内部 wire Op，外部客户端无法触发） |

### kimi 对 ext_notification 的真实消费状态（用户质疑验证）

| kimi 版本 | ext 实现 | 状态 |
|-----------|---------|------|
| **acp-adapter**（旧版 kaos，`acp-adapter/src/server.ts:849-860`） | `extMethod`/`extNotification` **显式实现** | **stub**——抛 `MethodNotFound`（注释明确"Phase 11 keeps it as a no-op stub"） |
| **acp-server**（新版，`acp-server/src/server.ts:675-699` createAcpAgentApp） | **未注册** ext handler | **静默丢弃**（SDK 连接层默认"unknown notifications 静默丢弃"） |

**修正**：kimi 不是"完全不消费"——acp-adapter 有显式 handler 但抛 MethodNotFound（**显式报"不支持"**，非静默）；新版干脆不注册（**静默丢弃**）。两者都是"不支持"，但方式不同。**若要用 ext_notification 做提醒，需 fork kimi-code 注册 handler（转 inject）**——改外部依赖。

**ext 的 kimi 规划用途**（acp-adapter 注释）："route slash-command bridge / model-list / mode-list extensions through here"——**kimi 规划 ext 用于 slash 命令桥/模型列表，不是"提醒"**，且当前版本未实现（no-op stub）。

### 方案 A（事件流提醒）的可行形态

用户倾向"司机快睡着时激光提醒"——**不 fork kimi 前提下最接近的**：

```
hook 检测到越界（布局操作）
  → 记录提醒到壳事件流/日志（工具名 + 风险描述）
  → 大脑经事件流（cu_get_events / 壳事件）看到
  → 下轮决策参考（异步——这轮已调工具，下轮看到提醒）
```

**局限**：异步（下轮才看到），"聊胜于无"（用户评价）。**不打断执行、决策权在大脑**——符合"提醒"语义。

### 诚实的机制边界

1. **ACP 没有"轻量提醒"原语**——`ext_notification` 协议有但 kimi 两版均未实现；`session/prompt` 是重 turn（打断）；`inject` 是 kimi 内部
2. **不 fork 前提下的提醒通道**：
   - **方案 A**（事件流记录 → 大脑下轮看到）——异步，聊胜于无
   - **`session/prompt` 注入**——重提醒（打断执行），但能立即让大脑看到
3. **若要 kimi 原生支持轻量提醒**：需 fork kimi acp-server（给 ext_notification 加 handler → 转 `promptService.inject`）——改外部依赖（同 permission.rules.add 模式）

### sdk 原生 Agent 的流式纠偏机制：critic（对 ACP 托管 agent 无效）

> 补充调研（2026-08-09，用户问"有没有别的机制 最好是流式纠偏的 而不是事后 judge"后深挖）：goal judge 是**轮级事后审计**；sdk 内还有更细粒度的 **critic 机制**（action 级评估 + `run()` 内迭代回填），但只挂在 sdk 原生 `Agent` 上，**ACP 托管的 kimi 不消费**。

**critic 定义**（`sdk/agent/critic_mixin.py` + `sdk/critic/base.py`）：critic = 函数，输入 events（+git_patch）→ 输出 `CriticResult{score, success}`，评估 agent 动作质量。

| 配置项 | 值 | 说明 |
|--------|-----|------|
| `mode` | `finish_and_message`（默认） | 仅在 FinishAction 与 MessageEvent 时评估（性能友好） |
| `mode` | `all_actions` | **每个 action 后评估**（源码注释警告：显著变慢，每 action 一次 API 调用） |
| `iterative_refinement` | `{success_threshold, max_iterations}` | score < threshold → `Conversation.run()` **内部自动注入 followup** → agent 继续改进（**不等整轮结束**，run() 内循环） |

**实现位**：`Agent(CriticMixin, ResponseDispatchMixin, AgentBase)`（`sdk/agent/agent.py:354`）——critic 逻辑全在 CriticMixin（`_should_evaluate_with_critic`/`_evaluate_with_critic`/`_check_iterative_refinement`）。`APIBasedCritic`（`critic/impl/api/critic.py:47`）可接**外部 API 服务**（classify_trace 分类 + 行为 issue 标签 + 概率阈值触发 refinement）——壳自建 critic 服务理论上可接入。

**对 ACP 无效的证据链**：
1. `ACPAgent(AgentBase)`（`sdk/agent/acp_agent.py:1500`）**不继承 Agent / CriticMixin**——critic 字段逻辑不在其类上
2. `conversation/` 层 grep **无 critic 引用**——critic 评估点只在 Agent 类内部，不在 conversation 层
3. `AgentBase.step`（`sdk/agent/base.py:626`）为 abstractmethod，critic 评估不在 base 层

**结论**：critic 的"action 级流式评估 + run() 内回填"是 sdk 原生 Agent 的流式纠偏原语（比 goal judge 更细粒度、且 APIBasedCritic 可外接壳服务），但**够不着 ACP 托管的 kimi**——ACP 黑盒无"注入评估点"通道，评估了也塞不回去。**若不用 ACP、直接用 sdk 原生 Agent（LLM 直连式）**，critic + security_analyzer + confirmation_policy + goal loop **全可用**——这是"高入侵性控制"的 sdk 内嵌路径（替代协议方向见后续报告）。

## mode 的注入/配置方式

- **config.toml**：`default_permission_mode`（`permissionMode/configSection.ts:18-22`，schema enum manual/auto/yolo）——agent 创建时若 config 有值且 wire 未恢复已配置 mode，则 setMode（`agentLifecycleService.ts:194-198`）
- **wire 持久化**：mode 是 Agent scope wire 状态（`permissionModeService.ts:4-9`），经 `permission.set_mode` op 写 wire.jsonl，会话恢复保持原 mode（不被 config 覆盖）
- **ACP 设置**：
  - `session/set_mode`（acp-server `server.ts:431-446` → `session.ts:1103-1122`）→ `acpModeToToggles`（modes.ts:72-86）→ `agent.setPermission` → RPC → `permissionMode.setMode`
  - `session/set_config_option` 的 mode 臂（server.ts:463-469）→ 同一 setMode
  - **`session/new` 没有 mode 参数**（SDK 0.23.0 NewSessionRequest 仅 cwd/additionalDirectories/mcpServers）——需 new 后发 `session/set_mode`
- **临时/会话级确认**：setMode 只 dispatch wire op（`permissionModeService.ts:45-51`）**不写 config.toml**；广播仅限主 agent → 同会话子代理，不跨会话；wire journal 按 agent scope 隔离，ACP 会话销毁即废弃——**ACP 会话内设 mode 是会话级临时状态，不影响用户正常终端配置**

## 结论 / 与本项目的相关性

**约束 built-in 的最简 ACP 路径 = mode 级约束（会话级 set_mode=manual），非规则级**：

1. **manual 下 built-in Bash 触发 request_permission——是**（证据链完整）：Bash 不在 24 白名单（default-tool-approve.ts 无 Bash），也不命中 git-cwd-write（仅 Write/Edit）→ manual 下 1/3/9 跳过 → 落 12 fallback-ask → ask → requestToolApproval → ACP request_permission 审批流
2. **permission.rules 注入 ACP 不可达**（源码确认）：acp-server 无写 rules 接口（grep 无 rules 相关方法；AgentPermissionGate.data() 只读暴露）——规则级约束需改 acp-server
3. **mode 级约束可行且不改用户 config**：`session/set_mode {modeId:'default'}`（=manual，modes.ts:74-75）无需改任何代码，built-in bash 从"放行"变"ask（弹 request_permission）"，**仅影响该 ACP 会话**
4. **能力边界**：mode 只能"放行 → ask（需审批）"，**做不到静默 deny**（全 deny 需用户 deny 规则，ACP 不可达）；若目标是"拦截=必须弹窗审批"，manual 已达成；若"静默拒绝"，需改 acp-server 增加 rules 注入

**提醒 vs 拦截（2026-08-09 用户修正）**：目标不是"拦截"（hook 替大脑做决定），而是**"提醒 + 决策权在大脑"**（如"开车不疲劳驾驶"是提醒非锁定方向盘）：
- **ACP 无"轻量提醒"原语**：`ext_notification` 协议有但 kimi 两版均未实现（旧版 stub 抛 MethodNotFound / 新版静默丢弃）；`session/prompt` 是重 turn（打断）；`inject` 是 kimi 内部（ACP 不可达）
- **不 fork 最可行 = 方案 A（事件流提醒）**：hook 检测越界 → 记录提醒到壳事件流/日志 → 大脑经事件流（cu_get_events）下轮看到——**异步（下轮决策）、不打断、决策权在大脑**，用户评价"聊胜于无，相当于司机快睡着时高速公路激光提醒"
- **若要即时轻量提醒**：需 fork kimi acp-server（ext_notification handler → `promptService.inject`）——改外部依赖

**对本项目**：端到端闭环约束大脑 built-in 工具 → ① 用 ACP `session/set_mode=default(manual)` 触发 request_permission 审批流（临时 kimi 实例权限临时定义）；② 壳 hook（acp-hook）检测越界 → 方案 A 事件流提醒大脑（不拦截）——决策权在大脑；实测验证点 = ACP 会话 new 后 set_mode manual → 大脑调 bash → 验证 request_permission 审批流触发 + hook 提醒记录。

**诚实标注**：
- 审批触发"无 broker 静默 auto-approve"兜底（toolApprovalService.ts:133-134）——标准 ACP server 下不触发（推断，未实测）
- "built-in/MCP 统一闸门"基于 toolExecutorService 无分支推断（成立度高）
- 跨会话隔离依据 wire scope 语义推断（未逐条验证落盘路径）
- kimi ext_notification 消费状态经源码确认（旧版 stub / 新版未注册）——"不支持"结论确定，但具体失败形态（MethodNotFound vs 静默）按版本不同
