# Postmortem / 审计：computer-use 设计决策与验证闭环（2026-08-05）

> 创建日期: 2026-08-05 04:00
> 场景: computer-use 模块卡点讨论（2.1-2.5a）拍板 + 源码取证 + 端到端验证的审计归档。本轮无故障复盘，属设计决策与验证记录。

## 本轮背景

继续 computer-use 壳状态机卡点讨论，核心认知升级：**OpenHands 状态机不能照搬**（官方无状态语义文档，仅一行枚举注释）→ D1 修订为"消费壳状态 + 自研控制面语义"。

## 一、卡点拍板记录（已同步 spec/design）

| # | 卡点 | 拍板（2026-08-04/05） |
|---|------|----------------------|
| 2.1 | STUCK→FINISHED 扩展边去留 | **保留**，定性为 **mypi 控制面自研决策边**（OpenHands 壳无此概念——中止决策不在壳职责范围）；D1 修订（§0） |
| 2.2 | WAITING 中止语义 | **WAITING→FINISHED**（与 STUCK 对称，复用 `finish` 命令）；**关键约束：WAITING 场景 finish 必须拒绝挂起确认请求**（对齐 `reject_pending_actions`，否则小脑阻塞在确认点） |
| 2.3 | pause vs interrupt 合并 | **不合并**；MVP 只实现 `interrupt`（立即打断含 mid-LLM，computer-use 刚需），`pause` 无场景暂不实现（语义保留） |
| 2.4 | fork/navigate 提前 | **提前到 openhands-client**（transport 加 `sessionFork`/`sessionNavigate` + 命令 `fork`/`navigate`）——STUCK 第三张牌（回退换分支）；**ACP 张力**：壳侧事件树基于 ACP 转发重建，navigate 后壳重放给 kimi 的效果需壳对接实证 |

## 二、源码取证结论（决定性）

| 主题 | 结论 | 证据 |
|------|------|------|
| OpenHands 官方状态机文档 | **不存在**——仅枚举注释 + `is_terminal()` docstring；8 态语义从 run 循环代码涌现 | docs.openhands.dev API 参考 + state.py |
| ACP 协议版本 | **OpenHands main 用 ACP v1**（`initialize(protocol_version=1)`）；v2（3 态 + stopReason）是 2026-07-20 官方 draft，**别上生产、v1 长期共存**；OpenHands 无 v2 升级计划 | `acp_agent.py:2694` + `acp-v2-draft.mdx` |
| 事件树归属 | **OpenHands 壳（agent-server）自带**——kimi code 无事件树（线性 JSONL + condense + wire）；壳侧事件树 = 基于 ACP 转发事件的客户端重建；双记录是 ACP 模型必然（不共享存储） | `ConversationState._events` + kimi-code 无 parent_id 事件链 |
| OpenHands 角色注入 | 壳**设计上不给 ACP agent 注入角色**（"ACP agents own their tooling and prompt construction"）；AgentProfile 只有启动配置 | `agent_profile.py` |
| kimi configOptions | **只支持 model/thinking/mode**——不支持 systemPrompt（`set_config_option` 未知 configId -32602 拒绝；session/new 静默忽略） | `config-options.ts` + `server.ts` |
| 角色注入主通道 | **小脑工作目录 AGENTS.md**——kimi acp session = kimi agent 会话（`workDir = cwd`），原生加载 AGENTS.md 全量注入 | `server.ts` newSession + `agent-core-v2/.../context.ts` |

## 三、端到端验证闭环（✅ 实测）

| 验证 | 方法 | 结果 |
|------|------|------|
| AGENTS.md 角色注入生效 | workdir 放 AGENTS.md（约束"回答以'橙子：'开头"）→ spawn kimi acp → prompt"你是谁" | ✅ 回答"橙子：我是屏幕操作员 screen-operator…"且思考过程引用 AGENTS.md 约束 |
| 小脑快模型选型 | `configOptions.model = deepseek-v4-flash` + 每阶段时间标签 | ✅ **总 7.4s**（握手 0.7s / 会话 0.4s / prompt 确认 4.2s / LLM 回答 2.1s）；默认推理模型分钟级（100+ thought_chunk），**不适用小脑"低功耗"定位** |
| configOptions 探测 | 8 个候选 key（systemPrompt/agentFile 等）session/new | 全部"接受"（静默忽略）——黑盒不可靠，最终以源码为准 |

## 四、研究结论

- **codex-vision-proxy**（GitHub）：本地 HTTP 反代（非 skill/MCP），LLM API 层图像→文字。参考价值：**focus hint**（`screen_perceive` 加可选 `focus` 参数，增强项）；**mypi MCP 不过度**（两跳 MCP 均生态强制）
- **手写 MCP 协议栈 = 显式抉择**（补登记 design §10.1）：官方 SDK 4.3MB + 15 依赖 vs 手写 407 行零依赖，离线自包含可移植（用户确认初心）
- **nut.js vs nuphus 评估**：登记为后续 roadmap（design §11 开放问题 12），当前 nuphus 链路已冒烟验证不换

## 五、新增/变更产物

| 产物 | 说明 |
|------|------|
| `src/openhands-client/smoke-kimi-speed.mjs` | **新增**：kimi acp 链路性能测试（时间标签 + 快模型 + AGENTS.md 注入验证一体）；后续 computer-use 时延性能测试用 |
| spec `architecture.md` | D1 修订 + 3.1 定位（壳行为取证）+ 3.6 加 WAITING→FINISHED 边 + §5 待办 3/4/5 |
| design `openhands-shell.md` | §3.5.3 加 sessionFork/sessionNavigate + §4 加 fork/navigate 命令 + §10.1 手写 MCP 决策 + §11 开放问题 5/12/13/14 |

## 六、遗留（进后续卡点）

- 2.5b：审批触发策略（kimi permission mode 触发侧源码取证）
- 2.5c：升级声明 elicitation（request_permission 方案）
- 2.5d：openhands-client 与 subagent-runtime 模块边界
- fork/navigate 的 ACP 张力端到端实证（壳对接时）
- screen 工具服务经壳 mcpServers 转发端到端（design §11 开放问题 11 剩余，D-T-3）
