# OpenHands ACP client 机制研究：用 ACP 协议控制 kimi code agent harness

> 场景: computer-use 的 L3（小脑）接入方式重设计——原设计是 spawn `kimi -p` CLI（一次性进程 + 插件 hooks 闸门），用户指出 `kimi -p` 与 `kimi -p session` 是完全不同的实现，期望**用 ACP 协议控制 kimi code 这个 agent harness**（引擎 = ACP client，小脑 = ACP server）。本文研究 OpenHands 的 ACP client 实现（参考）与 kimi 的 ACP server 能力（被控端），给出对 computer-use 壳设计的启示。

> 来源: 本地源码 `D:/learn/agent/openhands-sdk`（OpenHands software-agent-sdk，ACP client）+ `D:/learn/agent/kimi-code`（kimi acp-adapter，ACP server）+ OpenHands example `examples/01_standalone_sdk/40_acp_agent_example.py`
> 调研日期: 2026-08-04
> 依据: OpenHands `openhands/sdk/agent/acp_agent.py`（4160 行，client）；kimi `packages/acp-adapter/`（server.ts 1214 行 / session.ts 1715 行 / approval.ts 324 行）+ `docs/zh/reference/kimi-acp.md`（能力矩阵）

## 1. 核心发现（一句话）

**kimi code 本身就是 ACP server（`kimi acp` 子命令），OpenHands 是 ACP client（`ACPAgent(acp_command=...)` 拉起子进程）——computer-use 引擎可以扮演 ACP client 连接 kimi，用协议级能力（session 生命周期 / 流式工具事件 / 审批通道 / cancel）替代 spawn CLI，这才是"壳"的正确形态。**

## 2. 为什么 CLI 方式不够（接入方式的本质差异）

| 维度 | `kimi -p` CLI（现有 MVP） | `kimi acp`（ACP client） |
|---|---|---|
| 进程形态 | 一次性进程：spawn → 透传 stdout → 结束 | **常驻子进程**：JSON-RPC 会话，可多次 prompt/cancel/resume |
| 工具闸门 | 插件 PreToolUse hook（kimi 内部机制，`triggerBlock` deny） | **`session/request_permission` 审批**（外部 client 决策，`approve_once/approve_always/reject`） |
| 可观测性 | 透传 stream-json（阶段上报靠 workflow 约定） | **`session/update` 流式推送** `tool_call_start/progress`（tool_call_id/status/raw_input/raw_output）+ `UsageUpdate`（token） |
| 打断 | kill 进程树（taskkill /T /F） | **`session/cancel`**（协议级中断当前 turn） |
| 恢复 | `-r session_id`（CLI 续跑） | **`session/resume`**（跳过历史回放）/ **`session/load`**（含历史回放） |
| 会话枚举 | 无 | `session/list` |
| 工具暴露 | 插件 mcpServers（engine stdio MCP） | `session/new` 传 `mcpServers`（http/sse/stdio 转发） |
| 审批升级 | hook block（无大脑通道，只能拒绝） | request_permission → **引擎可决策：auto-allow / reject / 升级到大脑** |

**本质**：CLI 方式下引擎是"看客"（只能看输出 + 杀进程）；ACP 方式下引擎是"驾驶员"（协议级掌控会话）。壳的控制面语义（run/pause/interrupt/resume/confirm/abort）在 ACP 里全部有原生对应。

## 3. OpenHands ACPAgent（client 实现取证，参考）

### 3.1 接入方式（example 40_acp_agent_example.py）

```python
agent = ACPAgent(acp_command=["npx", "-y", "@agentclientprotocol/claude-agent-acp"])
conversation = Conversation(agent=agent, workspace=cwd)
conversation.send_message("...任务...")   # 发 prompt
conversation.run()                        # 驱动到 turn 完成
conversation.ask_agent("...侧问...")      # 无状态侧问（fork_session，不动主会话）
agent.close()                             # 关 ACP 子进程
```

- **ACPAgent 以子进程拉起 ACP server**（`ClientSideConnection`，Python `acp` 库），Conversation 的 run 主循环驱动它——OpenHands 把 ACP agent 当普通 agent 后端用（`agent_kind == "acp"`）
- **`ask_agent()` = fork_session 无状态侧问**：问完即弃（fork 累加器），不动主会话——这正是"大脑问小脑问题"的现成通道（如"你现在卡在哪？"）

### 3.2 session_update 事件映射（acp_agent.py:1223）

ACP server 流式推 `session/update`，client 按类型分派（`on_event`/`on_token`/`on_activity` 回调）：

| ACP 更新类型 | client 处理 | 落点 |
|---|---|---|
| `AgentMessageChunk` | 累积 + `on_token`（流式文本） | 主回复 |
| `AgentThoughtChunk` | 累积 | 思考过程 |
| `UsageUpdate` | 记录上下文窗口 + usage（**token 消耗可观测**） | 成本统计 |
| `ToolCallStart` | 存 entry + 立即 emit「started」事件（action 半边） | 工具卡片 |
| `ToolCallProgress` | 累积完整输出，**仅首次进入 terminal 状态 emit 一个事件**（O(n²) 修复，observation 半边） | 工具卡片更新 |

> **对 mypi**：`ToolCallStart/Progress` 正是引擎状态机的可观测性输入——引擎实时看到小脑每次 screen_* 调用（工具名/输入/输出/成功失败），不用等阶段上报。

### 3.3 request_permission 审批（acp_agent.py:1392）

OpenHands 的 client 端是 **auto-approve**（直接选第一个 option `allow_once`）——因为 OpenHands 不需要管控第三方 agent 的工具。**mypi 的引擎可以做成真审批**：白名单 auto-allow / 非白名单 reject / 需大脑确认的升级。

### 3.4 其他关键机制

- **activity 心跳**（`_maybe_signal_activity`）：ACP 工具调用在子进程内跑，不进 agent-server HTTP → 无心跳会被 idle 跟踪器 kill——引擎同理需要心跳保持
- **stdout/stderr 分离**：ACP 通道 stdout 保持干净（JSON-RPC），日志走 stderr（kimi 同样：`kimi acp` 日志走 stderr + `~/.kimi-code/logs/`）
- **继承 npm env 剥离**（`_strip_inherited_npm_env`）：避免子进程继承宿主 npm 环境导致库冲突

## 4. kimi ACP server 能力（被控端取证）

`kimi acp` 子命令：stdio JSON-RPC，无 banner，日志走 stderr。

### 4.1 稳定面方法覆盖（10/12 agent-side + 4/9 client-side）

| 方法 | 状态 | 对 computer-use 的意义 |
|---|---|---|
| `initialize` / `authenticate` | ✅ | 版本协商 + login 认证 |
| `session/new`（cwd + mcpServers） | ✅ | **创建小脑会话，传 engine MCP server**（screen_* 工具） |
| `session/load`（历史回放）/ `session/resume`（跳过回放） | ✅ | **resume 续跑**——session 由 kimi 管理，现场不丢 |
| `session/prompt`（text/image/resource 块） | ✅ | **run 注入任务**（resource 块可嵌 workflow） |
| `session/cancel` | ✅ | **interrupt 打断**（协议级，非 kill 进程树） |
| `session/list` / `session/set_mode` / `session/set_config_option` | ✅ | 会话枚举 / 模式切换（如切小脑模式） |
| `session/update`（reverse-RPC） | ✅ | 流式推送 `agent_message_chunk` / `tool_call*` / `plan` / `config_option_update` |
| **`session/request_permission`（reverse-RPC）** | ✅ | **工具审批 + elicitation 共用通道**——壳的工具闸门 + 大脑介入原生通道 |
| `fs/read_text_file` / `fs/write_text_file` | ✅ | kaos 层文件 I/O 路由到客户端（引擎可兜底文件操作） |
| `session/close` / `logout` / 终端 reverse-RPC | ❌ | 不支持（清理走 cancel + 关连接） |

### 4.2 审批通道语义（approval.ts 取证）

- 审批请求 `ApprovalRequest`：含 `toolName` / `action` / `toolCallId` / `display`（diff/command/plan_review 等展示块）
- client 回 `RequestPermissionResponse`，映射到 kimi `ApprovalResponse`：

| optionId | kimi 决策 | 语义 |
|---|---|---|
| `approve_once` | `approved` | 一次性允许 |
| `approve_always` | `approved` + `scope:'session'` | **session 级 allow 规则**（同 matcher 后续免审批 = 白名单 ACP 原生实现） |
| `reject` | `rejected` | 拒绝 |
| 未知 id | `rejected`（防御性） | 拒绝比放行安全 |

- **plan_review 分支**：`display.kind == 'plan_review'` 时选项扩展（plan_opt_i / plan_approve / plan_revise / plan_reject_and_exit）——kimi 的 exit-plan-mode 评审走审批通道
- **tool_call 关联**：审批与 tool_call_id 关联（可对应到已渲染的工具卡片）

### 4.3 MCP 转发

`session/new` 的 `mcpServers` → kimi 配置：`http`/`sse`/`stdio` 全部转发，`acp` 类型丢弃（warn）。**engine 的 screen_* MCP server（stdio）可以直接作为 mcpServers 传给 kimi**——小脑通过 ACP 会话拿到的 MCP 通道调 screen_* 工具。

## 5. 对 computer-use 的启示：引擎 = ACP client

### 5.1 控制面命令的 ACP 原生对应（替换 §2 壳命令表的一半）

| computer-use 壳命令 | ACP 调用 | 状态转换 |
|---|---|---|
| `run` | `session/new` + `session/prompt`（注入 workflow） | `IDLE→RUNNING` |
| `resume` | `session/resume` + `session/prompt`（带指令） | `PAUSED/WAITING/STUCK/ERROR→RUNNING` |
| `interrupt` | `session/cancel` | `RUNNING→PAUSED` |
| `confirm` | 审批 `approve_once` / 或 `session/prompt` 带指令 | `WAITING→RUNNING` |
| `abort` | `session/cancel` + 丢弃 session | `STUCK/WAITING→IDLE` |
| `status` | `session/list` + 本地 state | 无 |
| 工具闸门 | `session/request_permission` 回调（auto-allow 白名单 / reject / 升级） | — |
| 可观测 | `session/update`（tool_call* / usage / message_chunk） | — |

### 5.2 引擎 ACP client 的关键职责（对齐 OpenHands ACPAgent 参考）

1. **session_update 分派**：`ToolCallStart/Progress` → 引擎事件（工具调用可观测）+ 状态机输入；`UsageUpdate` → token 消耗记录（可观测性扩展，spec §5 待办 1 的"可观测性接口"）
2. **request_permission 决策器**：白名单 `approve_always`（一次审批装 session 规则）/ 非白名单 `reject` / 需大脑确认 → 升级事件（`engine.upgrade`）→ 大脑决定 approve/reject——**这是比插件 PreToolUse hook 更干净的工具闸门**
3. **活动心跳**：prompt 期间定期发 activity（防 idle 误杀，对齐 OpenHands `_maybe_signal_activity`）
4. **stdout 干净**：JSON-RPC 走 stdout，引擎日志走 stderr

### 5.3 阶段 1 harness 路线重新定位（D3 影响）

原设计（§7）：kimi 插件 PreToolUse/Stop hooks 闸门。ACP 方案下：

| 能力 | 插件 hooks（原路线） | ACP（新路线） |
|---|---|---|
| 工具闸门 | PreToolUse hook（kimi 内部，deny） | request_permission（外部 client 决策，approve/reject） |
| 工具观测 | PostToolUse hook | session/update tool_call* 流 |
| 打断 | （插件无 cancel） | session/cancel |
| 会话恢复 | `-r` CLI | session/resume（协议级） |
| 大脑通道 | hook block 无升级通道 | 审批升级 → engine.upgrade |

**结论：ACP 方案在"壳"的每个维度都更强，且 mcpServers 转发让 screen_* 工具照常可用——阶段 1 harness 应从"kimi 插件 hooks"转向"引擎 = ACP client"**。插件 hooks 仍可作为补充（如 Stop 完成闸门），但不再是 harness 主机制。

## 6. 开放问题（需拍板/进一步研究）

1. **小脑角色约束注入**：ACP 没有 `--agent-file`——screen-operator 的角色约束（工具白名单由审批策略承担；workflow 由 `session/prompt` 的 resource 块注入），但"系统提示/system prompt 注入"在 kimi ACP 下是否可行需验证（看 `session/new` 的 configOptions 是否含系统提示配置）
2. **审批触发策略**：kimi 侧哪些工具触发 `request_permission`（permission mode 驱动）？`session/set_config_option` 能否设 permission mode（默认 auto-allow 白名单 vs 全审批）？需看 kimi permission 策略源码
3. **kimi ACP 没有 `session/close`**：会话清理 = `session/cancel` + 关连接（kimi 侧进程退出）；`cleanup` 命令仍保留 kill 兜底
4. **TS ACP 库**：mypi 用 `@agentclientprotocol/sdk`（kimi acp-adapter 同款），client 端参考 OpenHands `ClientSideConnection` 语义；Python `acp` 库仅参考
5. **`ask_agent`（fork_session 侧问）**：引擎可复用——大脑向小脑侧问状态/进度，不动主会话（对齐 OpenHands example 40）
