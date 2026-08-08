# 调研：OpenHands 官方 goal 设计文档（自然语言说明）

> 场景: 找官方 goal API 的自然语言设计说明，验证之前源码分析（2026-08-07-0930 报告）的结论，特别是"裁判不下场动手"准则。**完整中文翻译见 `2026-08-07-0958-openhands-goal-docs-translated.md`**（本报告是英文原文要点摘录 + 源码交叉印证）

> 来源: https://docs.all-hands.dev/sdk/guides/agent-server/conversation-goals（官方文档，2026-06-19 更新）+ 本地源码交叉印证
> 调研日期: 2026-08-07

## 核心发现（一句话）

官方文档证实 goal = **普通会话上的可选"目标驱动后台策略"**（不建特殊会话/不 fork/不建独立历史）——一个后台驱动循环"跑 agent → 裁判审 → 回填 → 循环"，**裁判（judge）与执行（agent）硬分离**，用户消息可随时打断且不丢 goal 状态。

## 1. 官方定位（原文）

> "A goal is an **optional strategy on a normal remote conversation**. It does **not** create a special conversation type, a fork, or a separate history. The agent-server keeps using the same conversation events and adds a **background driver that audits progress** toward the objective."

**逐句拆解**：
- `optional strategy on a normal conversation`——不是特殊会话类型，是普通会话上的可选策略
- `not a fork / not a separate history`——不 fork、不独立历史，**复用同一事件流**
- `background driver that audits progress`——**后台驱动 + 审计进度**（audit = 裁判的动词）

**用途**（原文）：UI 的 `/goal` 命令流——用户设目标 → agent 持续工作 → UI 显示进度 + stop/resume 控制。

## 2. 行为流程（官方 Behavior 节，7 步）

启动 goal 时，agent-server：
1. **找到活会话**的 EventService
2. **拒绝**：会话已在跑 / 另一个 goal 已在跑
3. **创建 GoalController**（objective + max_iterations）
4. **启动后台任务并立即返回**（不阻塞）
5. **发 ConversationStateUpdateEvent**（key="goal", status="running"）
6. **把 objective 作为普通用户消息**发进同一会话历史
7. **跑 agent → 裁判审事件 → complete/capped 或回填 followup 循环**

**关键设计**（原文末句）：
> "A **normal user message interrupts** the active goal before that new user input is appended. This lets the **user take control without losing the goal state**."

——**用户消息优先打断 goal**（send_message 前 stop_goal_loop，源码 event_service.py:710 印证），用户接管且**不丢 goal 状态**（可 resume）。

## 3. 端点（官方 Endpoints 节）

| 端点 | 用途 |
|------|------|
| `POST /api/conversations/{id}/goal` | 设 goal + 启动后台驱动 |
| `POST /api/conversations/{id}/goal/stop` | 停活跃 goal，记录为 resumable |
| `POST /api/conversations/{id}/goal/resume` | 恢复最近被打断的 goal |

请求体：`{"objective": "...", "max_iterations": 10}`（max_iterations 默认 10，≥1）。

## 4. 状态事件（官方 Status Events 节）

客户端从流式 `ConversationStateUpdateEvent`（key=="goal"）渲染进度，value 字段：

| 字段 | 含义 |
|------|------|
| `active` | goal 驱动是否仍活跃 |
| `status` | running / complete / capped / interrupted |
| `iteration` | 当前审计轮次 |
| `max_iterations` | 迭代上限 |
| `objective` | 原始目标 |
| `verdict` | 最近一轮的裁判反馈（可选） |

**持久化**：状态事件随会话事件持久化——**server 重启后 resume 仍可用**（源码 _last_goal_loop_status 印证）。

## 5. Stop 与 Resume（官方 Stop and Resume 节）

- **stop**：取消后台 goal 驱动 → 记录 `status="interrupted"` → **不删会话历史** → 可 resume。**优雅停止**：模型调用在途时可能先完成再 idle。
- **resume**：读最后持久化 goal 状态 → **只恢复非终态**（complete/capped 不可 resume）→ 用相同 objective + 存储的 iteration 重建控制器 → 用 resume prompt 继续。

## 6. 错误处理（官方 Error Handling 节）

| 场景 | 结果 |
|------|------|
| Conversation not found | 404 |
| Conversation already running | 409 |
| Another goal already running | 409 |
| No resumable goal | 400 |
| Invalid objective or iteration cap | 400 / validation error |

**无 GET /goal 端点**（官方明说）："There is no dedicated GET /goal endpoint. To restore UI state on load, **read the conversation events** and use the latest ConversationStateUpdateEvent with key='goal'."——状态恢复靠读事件流，不是专用查询端点。

## 7. 与源码分析的交叉印证（2026-08-07-0930 报告）

| 官方文档 | 源码取证 | 一致 |
|---------|---------|------|
| "background driver audits progress" | `_run_goal_loop`（event_service.py:1344）后台 asyncio 任务 | ✅ |
| "judges the resulting events" | `judge_goal(judge_llm, objective, events)`（judge.py:43） | ✅ |
| "user message interrupts" | `send_message` 前 `stop_goal_loop()`（event_service.py:710） | ✅ |
| "status persisted, resume after restart" | `_last_goal_loop_status` 倒序扫事件（event_service.py:1471） | ✅ |
| "complete/capped not resumable" | `no_resumable_goal` 拒绝（event_service.py:1503） | ✅ |
| 状态事件 value 字段 | `GoalStatus` 模型（controller.py:41）字段完全一致 | ✅ |
| 409 already running | `goal_already_running` / `conversation_already_running` | ✅ |

**零冲突**——官方自然语言文档和之前逐行源码分析完全一致，之前报告的结论可靠。

## 8. 对 mypi 的意义（补充 0930 报告的 §9）

1. **"裁判不下场动手"准则的官方表述**：goal = "background driver that **audits** progress"——audit（审计）是裁判的本职，driver（驱动）只做 I/O。文档虽未明写"裁判不能下场"，但"audits + background driver + 复用同一事件流"的设计语义就是：**执行和裁判分离，裁判只审不干**。

2. **用户打断优先**（官方明文）：用户消息打断 goal 且不丢状态——这正是之前讨论的"主 agent 只做观测者，用户叫停才介入"的**官方级依据**。官方已经把"用户优先"做进协议。

3. **状态恢复 = 读事件流，无专用 GET 端点**：mypi e2e_result 收结论也应读事件流（final_response + goal 状态事件），不指望专用查询端点。

4. **resume 语义**（非终态才可 resume）：mypi e2e_intervene 的 goal_resume 应遵循——complete/capped 后 resume 会 400，需要先检查状态。

## 9. 结论

| 判断 | 说明 |
|------|------|
| **官方文档与源码零冲突** | 之前 0930 报告的源码分析全部被官方自然语言文档印证，结论可靠 |
| **goal = 普通会话上的可选后台策略** | 不是特殊会话类型，mypi 用官方 goal 不需要改会话结构 |
| **用户优先打断是官方设计** | 主 agent 只观测、用户叫停才介入 = 官方语义，不是 mypi 自创 |
| **裁判分离（audit vs driver）是设计核心** | "裁判不下场动手"准则成立 |

## 10. 关键文件/链接

- 官方文档: https://docs.all-hands.dev/sdk/guides/agent-server/conversation-goals
- SDK 源码: `openhands-sdk/openhands/sdk/conversation/goal/`（controller.py / judge.py / prompts.py / runner.py）
- 相关报告: `research/2026-08-07-0930-openhands-goal-api-logic.md`（源码级分析，本报告是官方文档补充）
