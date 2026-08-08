# 官方文档翻译：Conversation Goals（goal API 自然语言设计说明）

> 场景: 官方 goal API 设计文档完整中文翻译——方便快速查阅，不依赖网络重查。源码级分析见 `2026-08-07-0930-openhands-goal-api-logic.md`，官方文档摘录见 `2026-08-07-0952-openhands-goal-docs.md`

> 来源: [Conversation Goals - OpenHands Docs](https://docs.all-hands.dev/sdk/guides/agent-server/conversation-goals)（官方，2026-06-19 更新）
> 翻译日期: 2026-08-07

---

# 会话目标（Conversation Goals）

**给普通 agent-server 会话添加一个可恢复的目标策略。**

一个 goal 是普通远程会话上的**可选策略**。它**不会**创建特殊的会话类型、**不会** fork、**不会**建立独立的历史。agent-server 继续使用同一份会话事件，只是添加一个**后台驱动**来**审计**（audit）朝向目标的进度。

**用途**：用于 UI 流程，例如 `/goal` 命令——用户设定目标，agent 持续朝它工作，UI 可以显示进度并提供停止/恢复（stop/resume）控件。

## 行为（Behavior）

客户端启动一个 goal 时，agent-server 会：

1. **找到活会话**的 `EventService`。
2. 如果**会话已在运行**或**另一个 goal 已在运行**，**拒绝**该请求。
3. 用 `objective` 和 `max_iterations` **创建 `GoalController`**。
4. **启动后台任务并立即返回**（不阻塞等待）。
5. 发出 `ConversationStateUpdateEvent`，`key="goal"`，`status="running"`。
6. 把 **objective 作为一条普通用户消息**发进同一个会话历史。
7. **运行 agent**，**裁判（judge）产生的事件**，然后要么发出 `complete`/`capped`，要么发送一条后续提示（follow-up prompt）并**循环**。

> **一条普通的用户消息会在新用户输入追加前打断当前活跃的 goal**。这让用户能接管控制，同时**不丢失 goal 状态**。

## 端点（Endpoints）

所有端点都在 agent-server 的 API 前缀下。

| 端点 | 用途 |
|------|------|
| `POST /api/conversations/{conversation_id}/goal` | 设置 goal 并启动后台驱动 |
| `POST /api/conversations/{conversation_id}/goal/stop` | 停止活跃的 goal 并记录为可恢复（resumable） |
| `POST /api/conversations/{conversation_id}/goal/resume` | 恢复最近一次被打断的 goal |

启动请求包含目标和一个可选的迭代上限：

```json
{
  "objective": "Refactor the authentication flow and verify tests pass",
  "max_iterations": 10
}
```

`max_iterations` 默认为 `10`，且必须 ≥ `1`。

## 状态事件（Status Events）

客户端应该从流式 `ConversationStateUpdateEvent`（`key == "goal"`）渲染 goal 进度。`value` 包含：

| 字段 | 含义 |
|------|------|
| `active` | goal 驱动是否仍活跃 |
| `status` | `running` / `complete` / `capped` / `interrupted` |
| `iteration` | 当前审计轮次 |
| `max_iterations` | 本次 goal 的迭代上限 |
| `objective` | 原始目标 |
| `verdict` | 最近一轮的可选裁判反馈 |

这些状态事件**与会话事件一起持久化**，所以 **server 重启后 resume 仍可工作**。

## 停止与恢复（Stop and Resume）

`POST /goal/stop` 会取消正在运行的后台 goal 驱动。取消路径会记录一条 `status="interrupted"` 的 goal 事件，因此 UI 可以停止把 goal 显示为活跃，且该 goal 之后可以恢复。**它不会删除会话历史。**

`POST /goal/resume` 读取最后持久化的 goal 状态。它**只恢复非终态**的状态；`status="complete"` 或 `status="capped"` 的 goal **不可恢复**。Resume 会用相同的 objective 和已存储的 iteration **重建控制器**，然后用一条 resume 提示继续。

**停止是优雅的**：如果一次模型调用已在途，它可能会在会话变为空闲之前完成。

## 错误处理（Error Handling）

| 场景 | 结果 |
|------|------|
| 会话未找到（Conversation not found） | 404 |
| 会话已在运行（Conversation already running） | 409 |
| 另一个 goal 已在运行（Another goal already running） | 409 |
| 无可恢复的 goal（No resumable goal） | 400 |
| 非法的 objective 或迭代上限（Invalid objective or iteration cap） | 400 / 校验错误 |

> **没有专门的 `GET /goal` 端点**。要在加载时恢复 UI 状态，请读取会话事件，并使用最新的 `ConversationStateUpdateEvent`（`key="goal"`）。

---

## 翻译说明（关键术语对照）

| 英文原文 | 中文 | 备注 |
|---------|------|------|
| optional strategy | 可选策略 | goal 不是特殊会话类型 |
| background driver | 后台驱动 | 只做 I/O 的循环 |
| audits progress | 审计进度 | **裁判的本职**——"裁判不下场动手"准则 |
| judge | 裁判 | 第二个 LLM，审事件判完成 |
| resumable | 可恢复 | interrupted 可恢复，complete/capped 不可 |
| iteration / max_iterations | 审计轮次 / 迭代上限 | GoalController 计数 |
| verdict | 裁判结论 | {score, complete, missing} |

## 与 mypi 的直接对应（一句话）

官方 goal = 普通会话 + 后台驱动（跑→裁判→回填循环），**用户消息优先打断且不丢状态**——支持 mypi"主 agent 只观测、用户叫停才介入"的架构；mypi e2e 复用官方 goal 循环 + errHits 确定性裁判叠加。

> 原文出处：[Conversation Goals - OpenHands Docs](https://docs.all-hands.dev/sdk/guides/agent-server/conversation-goals)
> 关联报告：源码级分析 [`2026-08-07-0930-openhands-goal-api-logic.md`](2026-08-07-0930-openhands-goal-api-logic.md)（消费矩阵）｜官方要点摘录 [`2026-08-07-0952-openhands-goal-docs.md`](2026-08-07-0952-openhands-goal-docs.md)
