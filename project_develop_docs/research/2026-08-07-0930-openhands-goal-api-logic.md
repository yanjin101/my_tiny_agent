# 调研：openhands goal API 业务逻辑（官方"目标驱动自主闭环"实现）

> 场景: 深挖 openhands-sdk 的 goal 接口（POST /api/conversations/{id}/goal 三态），弄清业务逻辑——mypi e2e 监督已改用官方 goal（方案 B），需要理解官方循环机制才能正确设计监督/验收

> 来源: 本地源码 `D:/learn/agent/openhands-sdk`
> 调研日期: 2026-08-07

## 核心发现（一句话）

**goal API = "目标驱动的自主闭环循环"**：发目标 → agent 跑一轮 → **独立 LLM 裁判**审会话记录（transcript）判"完成没"→ 没完成就回填"缺什么"让 agent 继续 → 直到裁判判定完成或达迭代上限。它不是"一次性任务"，是**有裁判的自我迭代**。

## 1. 入口：三个 HTTP 端点（conversation_router.py 取证）

| 端点 | 方法 | 参数 | 作用 |
|------|------|------|------|
| `POST /api/conversations/{id}/goal` | start | `{objective, max_iterations(默认10)}` | 启动 goal 循环 |
| `POST /api/conversations/{id}/goal/stop` | stop | 无 | 停止循环（会话保留，可 resume） |
| `POST /api/conversations/{id}/goal/resume` | resume | 无 | 续跑被 stop 的循环 |

路由层只做 3 件事：校验 404/409（循环已在跑或会话在跑 → 409）→ 调 `event_service.start_goal_loop/resume_goal_loop/stop_goal_loop` → 返回 `Success()`。

**参数校验**（`StartGoalRequest`，models.py:580）：
- `objective`: 字符串，**不能为空**（GoalController 校验）
- `max_iterations`: 默认 10，≥1

## 2. 核心驱动：event_service 的 _run_goal_loop（event_service.py:1344）

goal 循环跑在**会话内**（不新建会话），是个 `asyncio` 后台任务。循环主体：

```
发目标/回填消息（send_message, run=False）→ 调 self.run()（跑 agent 一轮）
→ 等 run 完成 → 快照会话事件 → 调 GoalController 判定 → 决定继续 or 停止
```

**关键细节**：

1. **消息隔离**（`_from_goal_loop=True`）：goal 循环自己发的消息（目标 + 回填）带标记——**不进用户聊天流**（前端 should-render-event 过滤，研究 §3.1 印证）。反过来，**用户新发一条正常消息会先 stop_goal_loop()**（send_message:710）——用户介入优先于循环。
2. **忙检测**：启动前检查 `_goal_loop_task` 未完成 或 会话在跑 → 拒绝（409）。加 `_run_lock` 原子化防并发。
3. **早停三态**：每轮 run 后查会话执行状态，若 `PAUSED / ERROR / STUCK` → 循环中断（状态=interrupted，可 resume）。
4. **状态发布**：每轮发 `ConversationStateUpdateEvent{key:"goal", value: GoalStatus}`——前端渲染 goal 横幅（objective/iteration/max_iterations/status/verdict），前端研究 §4.3 的 goal-status-banner 就是读这个。
5. **结果缓存**：`_goal_loop_outcome` 存最终 GoalOutcome（status=complete/capped）。

## 3. 决策核心：GoalController（controller.py，纯决策无 I/O）

**架构分层**：GoalController 是**传输无关的决策大脑**（不发消息、不跑 agent，只判定），event_service 是**驱动器**（负责所有 I/O）。同步 driver（run_goal）和异步 driver（agent-server 任务）共享同一决策逻辑。

```
GoalController.__init__(objective, judge_llm, max_iterations)
  → start()          = 返回第一条要发的消息（就是 objective 本身）
  → on_run_finished(events) = 每轮 agent 跑完后判定：
      iteration += 1
      verdict = judge_goal(judge_llm, objective, events)   ← LLM 裁判
      if verdict.complete            → GoalDone(complete)
      if iteration >= max_iterations → GoalDone(capped)     ← 达上限也停
      else                           → GoalContinue(followup, verdict)
        followup = "The goal is NOT yet complete (audit iteration N). Outstanding: {missing}..."
```

**两种终止**：
- `complete`：裁判判定完成（真达成）
- `capped`：达迭代上限停（没完成但不再试）——**驱动方不猜**"静默结束算成功还是失败"，status 明确区分

## 4. LLM 裁判：judge_goal（judge.py）

**goal 的灵魂 = 第二个 LLM 当裁判**，判定"objective 是否已被 agent 证明完成"：

```
judge_goal(judge_llm, objective, events):
  1. 过滤事件 → 只留 LLMConvertibleEvent
  2. 渲染成 transcript："role: text" 明文（排除 system prompt——省 token）
  3. 拼 JUDGE_PROMPT（objective + transcript）
  4. judge_llm.completion()（强制非流式——复用流式 agent LLM 不报错）
  5. 解析 verdict JSON {score, complete, missing}
```

**裁判 prompt 核心规则**（prompts.py:JUDGE_PROMPT）：
> "把 objective 拆成具体需求，**逐个在 transcript 里找权威证据**（文件内容/命令输出/测试结果）。缺失/不确定/只声称未验证的证据 = 不满足。"
> 输出 STRICT JSON：`{"score": 0-1, "complete": bool, "missing": "还缺什么"}`

**保守原则**：
- 裁判响应解析失败 → 返回 `score=0, complete=false, missing="could not be parsed"`（**宁可继续跑，不假完成**）
- `complete` 默认 = `score >= 1.0`（除非显式传 true）
- score 强制 clamp 到 [0,1]

### 4.1 裁决过程（大白话，2026-08-07 补充）

**一句话**：裁判 = **独立的旁观 LLM，不看执行者的自我宣称，只看执行过程落下的可验证证据（文件内容/命令输出/测试结果），评估"目标被证明完成的概率"（score）**。

**逐层拆解**：

**① 裁判看什么**（judge.py:56-58）：
不是看 agent 的自我汇报，而是把**整个执行过程的全部事件**快照下来（event_service.py:1362 `list(conversation._state.events)`），过滤成"谁说了什么"的明文 transcript（排除 system prompt，省 token）。

**② 裁判怎么判**（prompts.py:6-25）：
裁判是独立 LLM，任务只有一句——"这个目标真的完成了吗？"方法：
1. 把目标**拆成具体需求**
2. 逐个需求去 transcript 里找**权威证据**（文件内容 / 命令输出 / 测试结果）
3. **核心准则**："缺失、不确定、只声称没验证的证据 = 不满足"（prompts.py:15-16）

> **他证取代自证**：agent 说"我搞定了" → 裁判无视（自证无效）；agent 留下了文件改了/测试跑了/输出正确 → 裁判看这些证据判"可证明完成"。

**③ 判完输出什么**（judge.py:117-121）：
一个 JSON verdict `{score, complete, missing}`——完成概率 / 是否完成 / 还缺什么。

**④ 怎么驱动循环**（controller.py:119-133）：
- `complete=true` → 停（GoalDone, status=complete）
- 没完成且没到上限 → 把 missing 塞进 followup 回填给 agent："还缺 X，去补，补完跑测试拿证据" → 继续跑
- 没完成但到上限 → 停（status=capped，**明确区分"真完成"和"到顶没完成"**）

**⑤ 保守兜底**（judge.py:105-109）：
裁判响应解析失败 → `score=0, complete=false`——**宁可继续跑，不假完成**。

**关键概念澄清**：
- **不是评估执行者"可不可信"**（主观信任），是评估**目标"可不可证明完成"**（客观证据充分性）——score 官方定义为 "Probability that the full objective is **provably** done"（judge.py:32）
- **"他人的角度"的本质 = 他证取代自证**：agent 不能自己判自己完成（裁判下场动手 = 自证失效），必须有个旁观者审记录
- **对应 mypi errHits**：errHits 是**工具算出来的确定性证据**（比 LLM 裁判"从 transcript 找证据"更硬）——同一个"他证不靠自证"哲学，mypi 用程序实现，官方用 LLM 实现

**数据流完整追踪**见 `coderead/openhands-goal-judge/dataflow.md`（coderead-dataflow：载体定义 → 管道追踪 → 状态跃迁 → 变异热点）。

## 5. 三个 prompt 的分工（prompts.py）

| Prompt | 用途 | 关键指令 |
|--------|------|---------|
| `JUDGE_PROMPT` | 裁判判定 | 拆需求 → 找权威证据 → JSON 输出 |
| `FOLLOWUP_PROMPT` | 未完成时回填给 agent | "检查工作区真实状态（**不靠记忆**），对每条剩余需求做具体进展 + 跑测试拿证据" |
| `RESUME_PROMPT` | resume 续跑首条消息 | "重新检查真实状态，继续朝原目标做可验证进展" |

**"不靠记忆"是高频指令**——防止 agent 凭上下文猜，强制重新验证。

## 6. resume 机制（event_service.py:1485）

resume 从**最后持久化的 goal 状态事件**重建循环：
1. `_last_goal_loop_status()`：倒序扫会话事件，找最后一个 `key="goal"` 的 ConversationStateUpdateEvent
2. 状态为 complete/capped → 拒绝（`no_resumable_goal`）
3. 重建 GoalController（objective/max_iterations 从状态取，iteration 恢复）
4. 首条消息 = `RESUME_PROMPT`（不是重新发 objective）

**跨重启可用**：goal 状态事件持久化在会话事件流——server 重启后 resume 仍能续跑。

## 7. Session 架构：唯一记忆体 + 无状态裁判（架构思想，2026-08-07 补充）

### 7.1 五个模块的职责（源码事实）

| 模块 | 职责 | 用不用 LLM | 有没有 session |
|------|------|-----------|---------------|
| `conversation_router`（路由层） | HTTP 端点 + 404/409 校验 | ❌ 不用 | ❌ 无 |
| `event_service`（驱动层） | 循环 I/O：发消息 / 跑 agent / 读状态 / 快照 / 发 GoalStatus 事件 | ❌ 不直接调 | ✅ 读写（快照 + 写消息） |
| `conversation.agent`（AgentBase/ACPAgent） | **执行者**——真正跑 LLM 干活 | ✅ 用（agent 的 LLM） | ✅ **有**——读 `conversation._state.events`，增量累积，跨轮保持上下文 |
| `GoalController` | **纯决策器**——不发消息/不跑 agent/不调 LLM，只把 events 转给 judge 判"继续/停" | ❌ 不用 | ❌ 无（只收 events 参数转发，不消费） |
| `judge_goal` | **无状态裁判**——单次 completion 审全量快照 | ✅ 用（judge_llm） | ❌ **无**——每轮临时快照，审完即弃 |

**执行链**：`event_service._run_goal_loop → self.run() → conversation.agent（执行者，有 session）`，每轮结束 → 快照事件 → `GoalController（纯决策）` → `judge_goal（无状态裁判，审全量）`。

### 7.2 关键：judge 无状态 = 每轮全量快照审（event_service.py:1362 + judge.py:56 取证）

```python
# event_service.py:1362 —— 每轮临时快照全量事件
def _snapshot_and_judge():
    with conversation._state:
        events = list(conversation._state.events)   # ← 全量，不是增量
    return controller.on_run_finished(events)

# judge.py:56-67 —— 渲染全量 transcript，单次 completion，无状态
convertible = [e for e in events if isinstance(e, LLMConvertibleEvent)]
transcript = _render_transcript(convertible)                    # role: text 明文
response = judge_llm.completion(messages=[...prompt(transcript)...])  # 一次对话，审完即弃
```

judge **不维护自己的历史**——每次都是"objective + 全量 transcript"拼成一个 prompt 的单次对话。

### 7.3 Session 架构图（唯一事实源 + 两种消费方式）

```mermaid
flowchart LR
    subgraph 唯一session
        E["conversation._state.events<br/>（会话事件流 = 唯一事实源）"]
    end
    AG["conversation.agent（执行者）"] -->|"增量累积消费<br/>（记忆型，跨轮保持）"| E
    J["judge_goal（无状态裁判）"] -->|"全量快照审<br/>（无记忆型，每轮重看全部）"| E
    G["GoalController（纯决策）"] -.->|"只转发 events，不消费"| J
    E -->|"goal 循环消息也写入<br/>（_from_goal_loop 标记）"| AG
```

**架构思想**：整个 goal 循环**只有一个 session（conversation._state.events）**——执行者增量消费（记忆型），裁判全量快照审（无记忆型），GoalController 夹在中间纯决策不碰事件。这不是"三个模块各自存 session"，是**共享唯一事实源 + 两种消费方式**。

### 7.4 含义（对 mypi）

1. **token 成本曲线**：judge 每轮审全量 transcript——成本随会话增长**线性上涨**（官方默认复用同模型也是为了省成本）。
2. **裁判无状态 = 天然可替换**：judge 不依赖任何历史，mypi 自研"确定性裁判"（errHits）形态同构——无状态单次判定。
3. **执行者有记忆、裁判无记忆的不对称**是设计要点：记忆只属于执行者，裁判每次"失忆重审"反而防自证。

### 7.5 消费矩阵：谁消费状态机状态 / session 状态 / LLM call（2026-08-07 用户追问，源码核对）

goal API 内部 5 个模块，按"消费什么"区分——**三类状态源**：
- **状态机状态** = `execution_status`（8 态：idle/running/paused/...）——会话生命周期，壳维护
- **session 状态** = `conversation._state.events`（事件流）——会话历史/记忆
- **LLM call** = 单次模型调用

| 模块 | 状态机状态<br/>（execution_status） | session 状态<br/>（_state.events） | LLM call | 证据 |
|------|-------------------------------|----------------------------------|----------|------|
| `conversation_router`（路由层） | ✅ **读**——409 判断（会话在跑/循环在跑） | ❌ | ❌ | conversation_router.py:303/343 |
| `event_service`（驱动层） | ✅ **读**——早停判断（PAUSED/ERROR/STUCK 中断循环）；**写**——状态更新事件 | ✅ **读**——每轮快照 events 给 judge；**写**——goal 循环消息/GoalStatus 事件 | ❌ **不调**——只驱动 agent 跑 / 发消息，自己不 completion | event_service.py:631-639（读状态）、1362（快照）、1398/1435（发消息） |
| `GoalController`（决策层） | ❌ | ❌ **不消费**——events 只是参数，转发给 judge | ❌ **不调**——judge_llm 是构造时注入，转发给 judge_goal | controller.py:103-111 |
| `judge_goal`（裁判层） | ❌ | ❌ **不读**——收到的是快照参数（渲染成 transcript），非事件流引用 | ✅ **唯一直接调**——`judge_llm.completion()` 单次 | judge.py:65-67 |
| `conversation.agent`（执行者） | 受状态机**约束**（RUNNING 才能跑）但不自己消费 | ✅ **读**——增量累积做上下文 | ✅ **调**——每次 run 的模型调用 | agent 内部 |

**一句话**：
- **状态机状态**：路由层读（409）+ 驱动层读（早停）/写（状态事件）——**只有这两层碰**
- **session 状态**：驱动层读快照 + 写消息，执行者增量读——**唯一记忆体，两种消费**
- **LLM call**：只有执行者（干活）和裁判（判定）直接调——**驱动/决策/路由都不碰 LLM**
- **GoalController 最干净**：三种状态全不碰，纯转发 events + 数 iteration

**对 mypi 的启示**：mypi 的 e2e 若对齐这个架构——
- e2e_observe 应消费**状态机状态**（execution_status，判停滞）+ **session 快照**（审进度）→ 对应 event_service 的读
- e2e_result 的确定性验收（errHits）→ 对应 judge_goal 的"裁判位"，但用确定性字段而非 LLM call
- e2e 不该自己持有 session——像 GoalController 一样，只收参数判定（无状态裁判）

## 8. 完整调用链流程图

```mermaid
flowchart TD
    subgraph HTTP 层
        A["POST /api/conversations/{id}/goal<br/>StartGoalRequest{objective, max_iterations}"]
        B["POST /{id}/goal/stop"]
        C["POST /{id}/goal/resume"]
    end

    subgraph 路由层 conversation_router
        A1["校验 404/409<br/>（循环已在跑/会话在跑 → 409）"]
        B1["校验 404"]
        C1["校验 404 + no_resumable_goal"]
    end

    subgraph 驱动层 event_service
        D["start_goal_loop()<br/>忙检测 + _run_lock + 建 asyncio 后台任务"]
        E["_run_goal_loop()<br/>发目标消息（_from_goal_loop=True）"]
        F["self.run() 跑 agent 一轮"]
        G{"会话状态?<br/>PAUSED/ERROR/STUCK"}
        H["中断<br/>状态=interrupted"]
        I["快照会话事件 + on_run_finished()"]
        J["发 GoalStatus 状态事件<br/>（UI 横幅数据源）"]
    end

    subgraph 决策层 GoalController
        K["iteration += 1"]
        L["judge_goal()<br/>LLM 裁判审 transcript"]
        M{"verdict.complete?"}
        N["GoalDone<br/>status=complete"]
        O{"iteration >=<br/>max_iterations?"}
        P["GoalDone<br/>status=capped"]
        Q["GoalContinue<br/>followup=还缺什么"]
    end

    subgraph 裁判层 judge
        R["渲染 transcript（排除 system）"]
        S["JUDGE_PROMPT 拆需求找证据"]
        T["解析 verdict JSON<br/>解析失败→保守 score=0"]
        U["verdict{score, complete, missing}"]
    end

    A --> A1 --> D
    B --> B1
    C --> C1
    D --> E
    E --> F --> G
    G -- "是" --> H
    G -- "否" --> I
    I --> K --> L --> M
    M -- "是" --> N
    M -- "否" --> O
    O -- "是" --> P
    O -- "否" --> Q
    Q -->|"回填 followup（_from_goal_loop）"| E
    L -.->|"读会话事件"| R --> S --> T --> U
    N --> J
    P --> J
    H --> J
```

## 9. 与 mypi 的关系

### 9.1 消费矩阵：mypi 三角色 ↔ 官方 goal 模块（2026-08-07 用户要求，对齐消费模型）

**官方 goal 内部模块**按消费模型分四类：`event_service`（驱动，读状态机+session，不调 LLM）/ `conversation.agent`（执行者，读 session，调 LLM）/ `GoalController`（纯决策，三不碰）/ `judge_goal`（裁判，唯一直接调 LLM）。

**mypi 三角色消费矩阵**（源码事实：brain-control.ts / e2e-mcp.ts / cli.ts 均 `createOpenHandsClient`）：

| mypi 角色 | 消费什么 | 对应官方模块 | 差异 |
|-----------|---------|-------------|------|
| **主 agent**（e2e-mcp 监督） | 读**状态机状态**（e2e_observe 判停滞）+ 读**session 快照**（审进度/结论）；**不调 LLM**（监督不用 LLM call，确定性信号） | `judge_goal`（裁判位）+ `event_service` 的读（观察） | 官方 judge 是 LLM call，mypi e2e 是**确定性裁判**（errHits） |
| **大脑**（brain-control） | 读**状态机状态**（cu_status 校验命令合法性）+ **不持 session**（它消费的是"小脑的会话"，经 client 转发）；**不调 LLM**（brain-control 是程序，不是大脑的 LLM——大脑 LLM 是壳内 ACPAgent） | `GoalController`（决策位）+ `conversation_router`（校验位） | 官方 GoalController 是纯程序，mypi 大脑也是程序层（brain-control server）——**同名"大脑"易混：brain-control = GoalController 位，不是 LLM 大脑** |
| **小脑**（壳内被管会话 kimi acp） | 读 **session**（kimi acp 上下文累积）+ **调 LLM**（跑 workflow 干活） | `conversation.agent`（执行者位） | 官方执行者是 `conversation._state.events` 记忆，mypi 小脑是 kimi acp 自身上下文——**记忆载体不同，角色同构** |

**关键澄清（命名陷阱）**：mypi 的"大脑"有两层——**LLM 大脑**（壳内 ACPAgent 会话，真·决策 LLM）和 **brain-control MCP**（程序，包装 client 给大脑用）。消费矩阵里对应官方 GoalController 的**是 brain-control 程序层**，不是 LLM 大脑；LLM 大脑实际跑在 `conversation.agent` 位（即和小脑同构的被管会话）。

**角色映射全景**：

```
官方 goal API                     mypi
conversation_router（校验）   ←→  主 agent e2e 监督（e2e_spawn 前置校验）
event_service（驱动循环）     ←→  主 agent 监督循环（observe→intervene→result，cron 兜底）
conversation.agent（执行者）   ←→  小脑（kimi acp 被管会话，跑 workflow）
GoalController（决策闸门）     ←→  brain-control 程序层（cu_* 命令合法性校验）
judge_goal（LLM 裁判）         ←→  e2e_result 确定性验收（errHits 判完成，替代 LLM 裁判）
```

**一句话**：mypi 用官方 goal = 把"执行者位"给**小脑**（官方 conversation.agent）、"决策闸门位"给 **brain-control 程序**（对应官方 GoalController）、"裁判位"给**程序化裁判**（官方 judge_goal 已内建 + errHits 确定性叠加）——**LLM 大脑不嵌进 goal 循环，在循环外做有记忆的监督；主 agent 不做裁判，只做观测者**（详见 §9.5 最终结论）。

### 9.2 mypi e2e 监督与官方 goal 的对照

mypi e2e_spawn 已改调官方 goal（方案 B，2026-08-07）——理解官方机制后确认几个关键对齐点：

| mypi 概念 | 官方 goal 对应 | 说明 |
|-----------|--------------|------|
| e2e_spawn 注入目标 | `objective` | 官方把它作为第一条消息发给 agent |
| 大脑闭环迭代 | `_run_goal_loop` 循环 | 官方自带"跑→审→回填"循环，**不需要 mypi 自造** |
| 判停滞介入 | 会话状态 PAUSED/ERROR/STUCK 早停 | 官方已处理（goal loop 遇卡状态自动中断） |
| 验收判据 errHits | judge 裁判的 complete/missing | 官方有 LLM 裁判审 transcript |
| e2e_result 收结论 | `final_response` + goal 状态事件 | 结论在事件流里 |

### 9.3 值得借鉴的机制（对 mypi 设计）

1. **双 LLM 结构（执行 + 裁判分离）**——agent 执行、独立 LLM 裁判审 transcript，防止"自己判自己完成"。mypi 的验收（errHits）是确定性字段，但复杂验收可考虑"裁判 LLM"兜底。
2. **保守判定原则**——裁判解析失败宁可继续跑不假完成；mypi 验收也应"证据不足 = 不通过"。
3. **"不靠记忆，重新验证"的 prompt 指令**——回填给 agent 时强制重查真实状态，防凭上下文猜。
4. **目标状态持久化 + resume**——goal 状态事件落盘，跨重启可续跑；mypi 的 goal_memory 有类似思路（状态外化）。
5. **消息隔离（_from_goal_loop）**——循环内部消息不进用户聊天流；mypi 的"大脑汇报 vs 用户可见"要区分。

### 9.4 不能照搬的

- **LLM 裁判的 token 成本**——每轮都审全 transcript，长会话成本高；mypi 的 errHits 确定性字段比它便宜可靠，裁判 LLM 只做兜底。
- **无记忆重验的强约束**——官方靠 prompt 指令约束 agent，mypi 用确定性工具面白名单约束（更强，见 e2e 监督设计）。

### 9.5 最终结论：裁判职责抽离，主 agent 只做观测者（2026-08-07 讨论定稿）

**背景**：今天讨论的最终架构修正——主 agent 不当裁判，裁判职责程序化。依据：① 官方设计"裁判不下场动手"（audit vs driver 分离，官方文档+源码双重确认）；② 主 agent 兼任裁判 = 双重身份（开发/裁判）切换靠自觉 = 弱约束；③ 官方 goal 已内建裁判循环（judge_goal），mypi 只需叠加确定性验收。

**最终架构**：

```
官方 goal 循环内（自治，不需要主 agent）：
  GoalController（确定性决策：iteration/上限）
  judge_goal（LLM 裁判：审结果判完成）
  + mypi errHits（确定性验收字段叠加）

主 agent（退出裁判位，回归本职）：
  ╰─ 只和用户一起观测（e2e_observe 看进度）
  ╰─ 只在用户叫停时才行动（e2e_intervene 终止 goal）
  ╰─ 用户要开发时 → 终止 goal → 切回开发模式
```

**对 e2e MCP 4 工具的重定位**：

| 工具 | 之前（主 agent 当裁判） | 之后（裁判抽离） |
|------|------------------------|-----------------|
| `e2e_observe` | 主 agent 判停滞介入 | **观测**（和用户一起看进度） |
| `e2e_intervene` | 主 agent 自主判断介入 | **仅用户叫停时终止**（语义收窄） |
| `e2e_result` | 主 agent 收结论判定 | **程序判定**（errHits 非空=完成），主 agent 只转达 |
| 判停滞介入 | 主 agent 自觉 | **归官方 goal 循环**（PAUSED/ERROR/STUCK 早停）或用户决策 |

**官方级依据**（官方文档原文）：
> "A normal user message interrupts the active goal before that new user input is appended. This lets the user take control without losing the goal state."

——**用户优先打断是官方协议语义**，支持"主 agent 只观测、用户叫停才介入"。

**为什么这是"确定性工程 × Agent 混合驱动"的彻底版**：裁判 = 确定性工程（程序 judge_goal + errHits），主 agent = Agent 观测者（不承担裁判判断）——约束不再靠主 agent 自觉，靠程序。

## 10. 关键文件索引（自查用）

- `openhands-agent-server/openhands/agent_server/conversation_router.py:315-400`（三个 goal 端点）
- `openhands-agent-server/openhands/agent_server/event_service.py:1291-1531`（_run_goal_loop 驱动 + stop/resume）
- `openhands-agent-server/openhands/agent_server/models.py:580`（StartGoalRequest）
- `openhands-sdk/openhands/sdk/conversation/goal/controller.py`（GoalController 纯决策）
- `openhands-sdk/openhands/sdk/conversation/goal/judge.py`（LLM 裁判 + 保守解析）
- `openhands-sdk/openhands/sdk/conversation/goal/prompts.py`（JUDGE/FOLLOWUP/RESUME 三 prompt）
