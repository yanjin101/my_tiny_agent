# pi ACP server 规格（ACP 托管 pi agent 重构）

> 创建日期: 2026-08-10 02:29
> 场景: 壳通过 ACP 托管大脑（agent runtime）需要"动作级介入 + 流式提醒 + 可观测"，kimi code 黑盒实现缺失轻量提醒通道（ext_notification 未消费）、critic 机制够不着 ACP 黑盒；经调研（A2A 等替代协议方向相反、ACP SDK 无 hook 注入、pi agent 原生具备全部所需原语）拍板：大脑 runtime 从 kimi code 换成 pi agent（earendil-works/pi），壳继续用 ACP 协议托管。

## 业务场景

壳（openhands agent-server + 本项目消费层）通过 ACP 协议托管一个**可编程、可深度介入**的大脑 runtime。pi agent 作为 ACP server（新增 `--mode acp` 入口），壳作为 ACP client，获得：**每个工具调用的审批介入（request_permission）、执行中不打断的流式提醒（ext_notification → steer）、全事件可观测（session/update）、jsonl 树形会话持久化**；LLM 用 kimi 模型 API（pi 自连，零注入）。

## 功能范围

### 什么要做

- **pi 侧 ACP server 入口**：`pi --mode acp`，stdio ndjson（JSON-RPC 2.0），复用 rpc-mode 的进程骨架（takeOverStdout + attachJsonlLineReader），协议换成 ACP（依赖 `@agentclientprotocol/sdk` 的 `AgentSideConnection`）
- **事件映射层**：pi `AgentEvent` → ACP `session/update` 各变体（`agent_message_chunk`/`agent_thought_chunk`/`user_message_chunk`/`tool_call`/`tool_call_update`），工具 id 前缀化防跨 round 复用冲突
- **审批桥（动作级介入）**：需要审批的工具注册表替换为 proxy（execute 第一步 → `request_permission` → 壳 approval 策略/guardrail 裁决 → 放行执行 / 拒绝返回 error result）；对应 kimi 侧 acp-hook 的注入点概念，但 pi 是协议原生（extension `tool_call` 钩子 + proxy tools），**不需要 monkey-patch**
- **提醒通道（流式提醒）**：ACP `ext_notification` → pi `session.steer()`（当前 run() 结束注入，pi 原生消费——kimi 做不到的原语）
- **会话生命周期**：`session/new`/`prompt`/`cancel`/`load`/`resume`/`list`/`set_model` 映射到 `AgentSession` + `SessionManager`（jsonl 树形持久化）
- **壳侧对接**：复用现有 ACP client 基建（openhands agent-server ACP client / 本项目消费层），审批响应走壳 approval 策略（guardrail LLM 判定，决策权在壳，语义 = 提醒 + 拦截按策略）
- **LLM 零注入**：pi 自连 kimi API（`kimi-coding` provider，`KIMI_API_KEY` env），壳只透传 env，API 请求不走壳

### 什么不做（Out of Scope，必填）

- **不改 pi 内核**：agent-loop / Agent / AgentSession 一行不改；`prepareToolCall` 加 `kind:"pending"` 挂起分支（约 30 行）**不做**——proxy execute 的 Promise await 已达成挂起
- **不做 host-executes-tools**：ACP v1 协议无此协商位（`ClientCapabilities` 无 hostExecution，官方文档 "Agents handle the actual execution"）；工具由 pi 本地执行 + 壳审批。**不做** proxy tools 全量替换 + 自建结果回传通道（那是宿主执行模型，超出 ACP 原生范围，且非需求必需）
- **不做 plan/permission mode 映射**：pi 无权限模式，ACP `session/set_mode` 语义（default/plan/auto/yolo）**不实现**（映射到 thinking/model 或忽略）——审批粒度完全由壳 ApprovalPolicy 决定
- **不 fork/不 PR pi 上游**：`--mode acp` 作为 pi 仓库内新增 mode（用户自有 checkout），暂不提交上游
- **不迁移 openhands-sdk 核心**：壳侧 openhands agent-server 保持现状（继续做 ACP client + 可观测性端点），本项目消费层逐步适配
- **不做中断 run() 恢复容错**（jsonl 里缺 toolResult 的恢复补 error result）——列为后续改进，非本 spec 范围

## 约束

- pi 内核文件不改（新增文件 + 新增 mode 入口 + 工具注册表运行时替换，全部在适配层）
- 壳 ↔ pi 通信 = stdio ndjson；协议 = ACP JSON-RPC 2.0（版本协商走 initialize）
- LLM 凭证：壳透传 `KIMI_API_KEY` env 给 pi 子进程，壳不持有/不注入 LLM 凭证
- 工具审批决策在壳（approval 策略 + guardrail LLM），pi 只发起 `request_permission` 并消费裁决
- 不硬编码路径（文档/代码均不写个人机器路径）
- 遵守模块依赖红线（谁不得 import 谁，见 check.config.json）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 大脑 runtime | kimi code → **pi agent**（earendil-works/pi） | kimi 黑盒：ext_notification 两版未实现（无轻量提醒）、critic 机制只对 sdk 原生 Agent 有效（ACP 黑盒够不着）、业务对 agent_runtime 入侵性高而 kimi 不给。pi 开源可编程：steer() 原生消费流式提醒、beforeToolCall/extension 钩子动作级介入、全事件流、jsonl 持久化。用户："我在考虑使用原生pi agent的可能性" | 业务场景 / 功能范围 |
| 托管协议 | **ACP**（pi 做 ACP server，`--mode acp`） | 壳已有 ACP client 基建（openhands agent-server）；A2A 方向相反（任务级不透明）、AGNTCY/MCP 不合适、pi 原生 RPC 无行业标准。用户明确"ACP 托管 pi agent" | 功能范围 1/2/4 |
| 工具执行模型 | **agent-executes-tools**（pi 自己执行 + 壳审批） | ACP v1 **无 host-executes-tools 协商位**（源码修正：ClientCapabilities 全集无 hostExecution；官方文档 "Agents handle the actual execution"）——之前"ACP = 宿主执行工具"的认知是错的；kimi 实际也是 agent 自执行 + 壳审批 | 功能范围 3 / 约束 |
| 审批桥实现 | proxy tools（execute 内 await request_permission） | pi 的 beforeToolCall/extension tool_call 钩子只能 block（立即物化 error result），**不能挂起等外部决定**；挂起点天然在 `tool.execute()` 的 Promise 上（await 壳裁决 → 放行执行/拒绝 error），agent loop 自然暂停 | 功能范围 3 |
| 提醒通道 | ACP `ext_notification` → pi `steer()` | pi **原生消费** steer（当前 run() 结束注入，不打断执行）——kimi 不消费 ext_notification 是全行业空白点，pi 补上了；这是相对 kimi 方案 A（事件流异步，聊胜于无）的质变 | 功能范围 4 |
| ACP server 位置 | **pi 仓库内新增 mode**（`--mode acp`） | 进程内嵌 AgentSession、事件直订阅（session.subscribe），不 double-spawn、不做"壳→pi RPC"双跳适配（事件中转劣化）；pi 是用户自有 checkout，可改（非 kimi 那种第三方产品） | 功能范围 1 |
| LLM 配置 | pi 自连 kimi API（零注入） | kimi-coding provider 用 `KIMI_API_KEY` env；ACP 托管只影响控制面不影响数据面，壳无需注入凭证 | 功能范围 8 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在**壳侧 ACP client（openhands-client）↔ pi ACP server 的端到端**上测试——新建 `--mode acp` 后，壳 spawn pi 子进程走 stdio：

```
initialize → session/new → prompt(目标) → pi 工具调用
  → tool_call 事件（壳观测）→ request_permission（壳审批：guardrail 判定）
  → 放行：tool_call_update 结果回传壳 / 拒绝：error result
→ ext_notification（壳发提醒）→ 下一 run() pi 上下文带提醒文本
→ session/cancel / session/load（resume 回放）
```

- **验证点 1（动作级介入）**：guardrail 判定 deny 的工具 → 不执行（error result 入事件流）
- **验证点 2（流式提醒）**：ext_notification → 下轮 prompt 上下文含提醒文本（对比 kimi：此通道不消费）
- **验证点 3（可观测）**：session/update 事件流含 message/thinking/tool_execution 全序列
- **验证点 4（会话持久化）**：中断后 session/load 恢复，jsonl 树形可回放

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 大脑 runtime | kimi code / pi agent | pi agent | kimi 黑盒无轻量提醒（ext_notification stub）、critic 够不着 ACP、业务入侵性高；pi 全原语（steer/钩子/事件/持久化）。**排除了 kimi**：fork kimi 改 ext handler = 改第三方产品 + 上游维护负担 |
| 2 | 托管协议 | ACP / pi 原生 RPC / A2A | ACP | 壳已有 ACP client 基建；A2A 刻意不透明（Part 无 function-call、INPUT_REQUIRED 合作式）；pi RPC 无标准（自建协议，壳与 pi 双跳劣化）。**排除 A2A**：与"高入侵性控制"需求背道而驰（调研结论） |
| 3 | 工具执行 | agent-executes / host-executes | agent-executes + 审批 | **源码修正**：ACP v1 无 host-executes-tools 协商位，官方文档 "Agents handle the actual execution"；host 执行需要自建结果回传通道（ACP 无此原语）+ proxy 全量替换，过度设计。壳的介入靠审批（request_permission）+ 事件观测 |
| 4 | 审批挂起 | beforeToolCall block / proxy execute await | proxy execute await | pi 的 block 语义 = 立即物化 error result（不等待、不执行）；挂起点在 `tool.execute()` 的 Promise（await 壳裁决自然暂停 loop，steer/cancel 照常可达）。**不改内核**（prepareToolCall 加 pending 分支约 30 行，非必需） |
| 5 | 提醒通道 | ext_notification→steer / 方案A事件流 / session/prompt | ext_notification→steer | pi 原生消费 steer（run() 结束注入不打断）；方案 A 事件流异步"聊胜于无"；session/prompt 重 run() 打断。**steer 是 pi 相对 kimi 的最大优势**，直接升级 |
| 6 | ACP server 位置 | pi 仓库 --mode acp / 本项目独立包 | pi 仓库 --mode acp | 进程内嵌 AgentSession 事件直订阅，复用 rpc-mode 骨架（takeOverStdout + jsonl reader）；本项目独立包 = 双跳适配事件中转劣化。pi 是用户自有 checkout，可改 |
| 7 | 审批裁决权 | 壳 / pi | 壳 | 壳的 approval 策略 + guardrail LLM 判定（对齐之前 PermissionBroker/guardrail 设计）；pi 只发起 request_permission 并消费裁决。**语义 = 审批拦截按策略，提醒按需**（决策权在壳的执行策略，提醒文本给大脑自主决策） |

## 接口定义

### pi 侧（新增 `--mode acp`）

```
pi --mode acp [--cwd <dir>] [--session <file>]      # stdio ndjson，JSON-RPC 2.0
```

### ACP 方法（agent = pi server，client = 壳）

| 方法 | 方向 | pi 映射 |
|------|------|---------|
| `initialize` | 双向 | 版本协商 + agentCapabilities（authMethods 省略） |
| `session/new` | client→agent | `SessionManager.newSession`（cwd 编码 session dir） |
| `session/prompt` | client→agent | `AgentSession.prompt`（空闲起 run；流式中带 steer 语义排队） |
| `session/cancel` | client→agent | `Agent.abort()`（幂等） |
| `session/load` / `session/resume` | client→agent | `SessionManager.setSessionFile` + `AgentSession.reload` |
| `session/list` | client→agent | `listSessionsFromDir` |
| `session/set_model` | client→agent | RPC `set_model` / `set_thinking_level` |
| `session/update`（事件） | agent→client | `agent_message_chunk`/`agent_thought_chunk`/`user_message_chunk`/`tool_call`/`tool_call_update` |
| `session/request_permission` | agent→client | proxy execute 第一步（工具审批门） |
| `ext_notification` | client→agent | → `session.steer()`（提醒注入） |

### 壳侧审批响应

- `selected`（放行，optionId）→ proxy execute 真正执行工具
- `cancelled`（拒绝）→ proxy execute 返回 error tool result（可带 terminate）
- 拒绝理由不入协议字段（记壳侧日志），提醒文本走 `ext_notification`

## 成功标准

- [ ] `pi --mode acp` 可被壳 spawn 并经 stdio 完成 initialize + session/new + prompt 全流程
- [ ] 工具调用触发 `request_permission`，壳 guardrail 判定 deny 后工具不执行（error result 入事件流）
- [ ] `ext_notification` 注入提醒 → 下轮 prompt 上下文含提醒文本（pi 消费，非 kimi 的 stub）
- [ ] session/update 事件流含 message/thinking/tool_execution 全序列（可观测性端点数据源）
- [ ] session/cancel 幂等打断；中断后 session/load 恢复可回放
- [ ] 壳侧零 LLM 凭证注入（KIMI_API_KEY 仅透传 env）
- [ ] `npm run check` 通过；端到端测试覆盖验证点 1-4

## 待办/开放问题

- 并行工具调用（executeToolCallsParallel 的 Promise.all 并发）时，壳侧多 in-flight 审批按 toolCallId 关联——适配器需处理（pi 原始 id 可能跨 round 复用，需前缀化）
- pi 事件流里"thinking_delta"的 ACP 映射（agent_thought_chunk）确认 kimi 侧事件形状对齐
- `session/set_mode`（default/plan/auto/yolo）在 pi 无对应物——默认忽略或映射 thinking/model，待壳侧确认是否需要
- 中断 run() 恢复容错（缺 toolResult 补 error result）列为后续改进（pi 已有 `failToolCallsFromTruncatedMessage` 可复用）
- 是否需要给 pi 侧补"工具审批策略配置"（哪些工具需审批）——默认全部工具都走 request_permission（审批粒度由壳决定）
