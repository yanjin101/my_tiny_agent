# LoopX 技术调研报告：long-running agents 的状态化控制面

> 创建日期: 2026-08-12 09:10
> 场景: 用户发现 GitHub 项目 huangruiteng/loopx 对本项目有参考价值，要求下载研究——本项目（my_tiny_agent）的 goal 闭环 / judge / steer / trace / workflow 状态管理正处"反复踩坑"阶段，需要外部成熟的状态控制面设计作为参照。
> 来源: `D:/learn/agent/loopx`（本地克隆，只读研究；报告内引用为相对仓库根的 `路径:行号`，换机器需重新克隆）

## 项目定位一句话

**LoopX 是一个 local-first、provider-neutral 的"长程 Agent 状态控制面"（stateful control plane）——它不执行任何 agent 工作，只负责让 objective/gates/todos/evidence/quota/handoff 在跨 session、跨 runtime、跨 agent 的漫长生命周期里保持稳定、可审计、可恢复。** 它解决的核心痛点是：模型上下文是工作内存不是长期状态——多日目标会经历上下文压缩、session 结束、模型切换、agent 交接，聊天记忆和定时器都不足以治理"会持续很久的工作"（README.md:42-46）。

项目自述："Keep the loop moving. Keep the judgment human."（让 loop 持续转，但判断权留在人手里，README.md:30）。自比"面向 agent 的 Kanban"——卡片带 identity/authority/evidence/continuation，移动卡片是受验证的操作符；看板只是投影，控制面契约才是真相（docs/development/control-plane-course/00-concept-primer.md:47-73）。

## 核心架构

```mermaid
flowchart TB
  subgraph Human["人类 / 操作员"]
    U["operator / reviewer<br/>目标 · scoped decision · reward"]
  end

  subgraph Kernel["LoopX State Kernel（本地事实源）"]
    R["Registry<br/>registry.json + 全局 registry"]
    AS["Active goal state<br/>ACTIVE_GOAL_STATE.md 工作台"]
    EL["Append-only event ledger<br/>JSONL · 幂等追加 · 确定性重放"]
    RH["Run history<br/>runs/*.json + index.jsonl"]
    Q["Compute quota + spend ledger"]
    ST["Status / attention queue 投影"]
  end

  subgraph Runtime["Agent runtime（可替换执行边界）"]
    H["Host / scheduler<br/>唤醒 · 有界一次执行"]
    A["Agent<br/>推理 · 工具 · session"]
    P["Provider<br/>外部调用 · observation · readback"]
    X["External truth<br/>repo · Git host · CI"]
  end

  U -->|"intent / approve / reward"| Kernel
  Kernel -->|"status / quota / interaction_contract"| U
  Kernel -->|"CLI packet<br/>quota should-run · todo claim"| H
  H --> A --> P --> X
  X -->|"observation / readback"| P
  P -->|"effect result"| A
  A -->|"validated writeback<br/>todo · evidence · refresh · spend"| Kernel
  Kernel -->|"projection（只读）"| ST
  ST --> U

  Kernel -. "concrete user gate / ask" .-> U
  U -. "approve / reject / defer" .-> Kernel
```

**执行路径与控制路径反向分离**（docs/architecture.md:110-119）：

```text
请求路径：Agent -> Capability -> Provider -> external system
控制路径：observation/readback -> Provider -> Capability
          -> typed transition proposal -> LoopX Kernel -> 下一 todo/gate/monitor/turn
```

关键设计：**执行面（data plane）与控制面（control plane）物理分离**——数据面回答"具体读写/测试/构建怎么执行"，控制面回答"为什么现在做这一步、谁有权做、完成后怎么继续"（00-concept-primer.md:129-147）。Kernel 是唯一持久状态 owner；runtime/Agent 是可替换的执行边界，不持有 durable truth。

## 核心机制详解

### 1. 状态内核：schema、持久化、重启恢复

**六层持久化结构**（docs/architecture.md:3-14）：Registry → Goal state → Run log（JSON+MD）→ Run history（compact index）→ Status/attention queue → Compute quota。

**Schema 只有两层**：`goal` 是稳定 `goal_id` 边界（一个 registry entry + 一个 active-state 文件 + 一条 quota lane + 一条 run-history 流 + 一个 status projection）；`todo` 是 goal 内部的结构化 checkbox，按 `todo_id` 寻址（docs/architecture.md:276-280）。Todo 是最小可执行/可等待单元，字段含 `status/task_class/action_kind/claimed_by/blocks_agent/global_gate/decision_scope/required_capabilities/required_write_scopes/unblocks_todo_id/resume_when/superseded_by/evidence` 等（loopx/control_plane/todos/contract.py:120-137）。

**持久化形态（local-first，纯 JSON/JSONL，无 DB 依赖）**：项目 registry `.loopx/registry.json`（原子写：临时文件 + fsync + `os.replace`，loopx/registry.py:43-68）；事件流 **JSONL append-only**（loopx/event_sourced_state.py:543-582）。

**重启恢复 = 事件溯源 + 确定性重放**。每 goal 一个 ordered event stream，事件带 `event_id/goal_id/event_type/recorded_at/append_sequence/producer/privacy/projection_version/refs/payload`。三类不变式：
- **幂等追加**：同 `event_id` 重复追加返回原事件，内容不同抛 `StateEventConflictError`
- **确定性重放**：`build_state_projection` 按 `append_sequence` 排序重放重建 todos + timeline，`event_stream_checksum`（sha256）校验完整流
- **并发安全**：追加持 `exclusive_file_lock`；todo 写路径还有 lease fence

`ACTIVE_GOAL_STATE.md` 保留为人类/agent 工作台（Markdown 投影），但 **canonical todo/history truth 属于事件流**——Markdown 编辑不构成 canonical 状态变更，除非经命令转成事件。

### 2. 操作符语义：claim / gate / monitor / writeback

| 操作符 | 回答的问题 | 机制 |
|---|---|---|
| **claim** | 这项工作由哪个 agent lane 接手？ | `todo claim` → 写 `claimed_by`。**软所有权，不是锁**；与注册 agent 身份校验绑定（未注册 identity 直接拒绝） |
| **gate** | 哪个 scoped decision 尚未满足？ | user gate todo（`task_class=user_gate`）+ decision scope + operator gate（approve/reject/defer） |
| **monitor** | 何时再看、何时停止？ | `task_class=continuous_monitor` todo + `result_hash`/`consecutive_no_change` 确定性信号 |
| **writeback** | 勾选后真的发生了吗？ | todo update/complete + evidence + quota spend-slot，全部落为事件 |

**验证是确定性工程，不是 LLM 判断**：
- **quota 热路径显式禁止调 LLM**：`quota should-run` 不应调用模型判定，因为会增加延迟/成本/非确定性/提示注入面（state-interaction-model.md:198-204）——"确定性工程 × Agent 混合驱动"的落地：能确定的不交给模型，模型只做有界执行
- **spend 前复查**：`quota spend-slot` 先重算 `should-run` guard 再写账，防"验证后状态已漂移仍花销"
- monitor 的"相对上次"语义用 **`result_hash` + `consecutive_no_change`** 指纹实现——与本项目 `content_changed`/`no_progress`/`errHits` 确定性信号同构

**Authority 分层**（00-concept-primer.md:343-348）：把"能看见 / 能提议 / 能执行 effect / 能提交 terminal"分开；`source_ref` 只存 sha256 摘要；旧批准只是 audit anchor，须编译成 `goal_boundary.write_scope` 才生效；todo 声明 `required_write_scopes` 而 boundary 不覆盖时路由到 repair 而非放行。

### 3. loop 机制：有界回合、quota、scheduler

**Loop 生命周期是一组协同的小状态机**（state-machine.md:1-6）：todo lifecycle / quota runtime / gate decision scope / owner route & handoff / evidence & rollout / scheduler & heartbeat / projection sink / onboarding / agent vision & replan。顶层循环固定：resolve registry+active state → 投影 todos/gates/evidence/identity → 问 `quota should-run` → 按结果执行一次有界段 / 问 concrete gate / 观察等待句柄 / 修控制面 / quiet no-op。

**有界回合（bounded turns）三层契约**：
- `LoopXTurnRoute`（执行前）：`ready_for_host / repair_required / replan_required / user_action_required / wait / blocked / contract_error`
- `LoopXTurnResultKind`（执行后）：`validated_progress / validated_completion / repair_required / replan_required / user_action_required / wait / host_failure / validation_failed / writeback_failed / quota_spend_failed`——**失败类是一等结果**
- `decide_loop_disposition` 是**纯函数**：从 validated Turn receipt + 新鲜 quota decision 推出六种 disposition（run_now/wait/user_action_required/repair/replan/terminal），不调模型、不睡、不改状态、不花 quota（loop_controller.py:1-18,466-486）；`BoundedTurnBudget` 用 `max_turns/completed_turns` 强制"预算内"，违反则拒绝无界继续

**Quota 决定下一次 tick**：每 goal 一个 `quota.compute` 数（0~1.0），`0` = Goal 级硬暂停；状态判定顺序（硬 gate 在前）：`blocked_health -> operator_gate -> focus_wait -> eligible -> waiting -> throttled -> paused`；**只有验证通过 + durable writeback 后才能 spend 一次**，quiet skip/preflight 失败不 spend；输出 `interaction_contract` 是机器可读主协议（mode=bounded_delivery/user_gate/scoped_user_gate_fallback/external_evidence_observation/monitor_quiet_skip/autonomous_replan/...）。

**Scheduler 角色刻意压到最小**："Scheduler 管理 cadence、due time 和 stateful backoff；不决定业务上该发布、晋级或结束，也不会因为被唤醒就自动获得写权限"。`scheduler_hint` 是等待策略不是执行许可，host 应用后须 ACK 回读实际值。

### 4. 与 agent runtime 的解耦：provider-neutral 三种接法

**核心原则：CLI 是 truth，skill 是行为契约，runner 是 loop driver**。典型 tick 只有 5 个命令：`quota should-run → todo claim → todo update → refresh-state → quota spend-slot`（README.md:243-251）。agent-onboard 返回的 re-entry instruction 保持稳定，且明确"不得缓存上一份 CLI packet/todo list/cadence"。

**三种适配深度**（state-interaction-model.md:481-512）：
- `in_loop`：worker 能在自己的 loop 里调 LoopX API/工具
- `wrapper`：LoopX 能启动/包装 worker（preflight + 注入 compact packet + 收集 stdout/artifacts + reducer）
- `passive_posthoc`：LoopX 只能事后观察输出（读 diff/log/artifact，分类、追加事件、生成 restart packet）

**ACP 的角色**：不是控制面核心协议，而是 benchmark 场景（SkillsBench 跑 Codex 类 agent）的 **host-worker 传输层**——`skillsbench_acp_relay.py` 做 ACP stdio relay（initialize/session/new/session/set_model/session/prompt）。对 Codex/Claude Code/Cursor 的接入走 heartbeat automation + goal 模式 / slash 命令 / skill facade，不依赖 ACP。**runtime 执行与状态更新严格分离**：执行路径 `Agent -> Capability -> Provider`，控制路径 `Provider readback -> Capability transition -> Kernel`；observation 不是 transition，provider receipt 也不是 accepted progress，直到 capability 验证 + Kernel 提交。

### 5. 人类判断保底："Keep the judgment human"

核心机制是 **concrete user gate 代替 vague "waiting for owner"**：gate 必须带具体 payload/question + 明确 scope（`decision_scope`：`kind:granularity:scope_key`），且**只阻塞被覆盖的作用域**，不阻塞无关可运行工作。

- **operator gate**：`approve/reject/defer` 三态，批准附带 resume contract——"重新读取当前 decision-point authority，不回放旧 checkpoint"
- **dangerous permissions 留给人**：credentials/production access/publish/merge 属 owner-held，capability gate 路由到 `ask_owner`，不 grant、不代发
- **user/agent channel 可有意分歧**：`scoped_user_gate_fallback` 下 `user_channel.action_required=true` 而 `agent_channel.must_attempt=true`——一个布尔折叠两者是投影错误
- **reward 绑定具体 run**：`human_reward` overlay 记录在 run 上，后续 controller tick 和 dashboard 能看到"哪个决策被奖励了"
- **steering audit**：autonomous tick 写新 Next Action 前须从多 lane 列 ≥3 候选、按 P0/P1/P2 优先栈选择、做 continuation check

### 6. 多 agent / peer 团队：平等身份 + claim/lease/handoff

**注册 agent 是平等的 peer**，无 durable leader、无 rank。工作归属：explicit `claimed_by` 或 active lease > unclaimed 须先 claim > agent-scoped replan obligation > unscoped replan 按 canonical work key 对排序后的注册 agent 集合做确定性 hash 指派（哈希选择不产生 rank）。

**Lease（硬租约）**：per-todo 粒度，`(goal_id, todo_id)` 是 contention unit；字段 `owner`（须注册 agent）+ `ttl`（默认 45 分钟）+ **`idempotency_key`**（执行实例 fence——agent id 不够，多个 host 进程可共享一个 peer identity）；todo 有 active lease 时 lifecycle 写必须提供正确 idempotency key，否则 `lease_fence_required` 拒绝——并发写冲突的 fail-closed 保障。

**Handoff**：review 是 `action_kind` 不是调度 rank；`excluded_agents` 防止作者重复认领；`successor_todo_ids`/`unblocks_todo_id` 记录依赖谱系；`continuation_policy=independent_handoff | same_agent_non_delivery`。

### 7. 证据与复盘

**Evidence Bundle** = artifact refs + source refs + validation result + blocker + rollback anchor，明确排除 raw 日志/transcript/credential。证据五要素：source、lineage、时间、新鲜度、适用范围。

**证据验证（确定性验收）**：
- **effect receipt 链**：`proposal -> authority check -> provider effect -> readback -> receipt -> state commit`；进程在 effect 成功后、receipt 写回前崩溃，恢复逻辑先 reconcile 而不是盲目重做
- **"命令返回 0"不等于业务效果发生**——项目反复强调的证据纪律
- monitor 用 `result_hash`/`consecutive_no_change` 判断是否真的变了，连续 2 次 stall 触发 `autonomous_replan_obligation`——与本项目确定性信号同构
- **rollback 不删除证据链**：追加 compensating fact + 建 successor

**复盘**：`review-packet` 聚合 owner 视角的 decisions/evidence/validation/unresolved gates；`review-batch` 批量审批带 digest 校验；run history 是跨 session 的紧凑证据轨迹；docs/archive/incidents/ 把失败案例归档为"预防分流"。**terminal closeout 专门审计**：`no_followup=true` 或空 frontier + 无 successor 才判终局。

## 与本项目（my_tiny_agent）的概念映射

| LoopX 概念 | 本项目对应 | 差异 / 可借鉴点 |
|-----------|-----------|----------------|
| lifetime goal（独立于会话的持久对象） | goal 循环（会话内状态机 start→RUNNING→FINISHED） | 借鉴：**goal 状态与执行会话解耦**——大脑/会话可换，goal 状态文件 + 事件流不丢；终局判定用"全部 todo 收敛 + no-followup 意图"的确定性证据，不是 judge 一次拍板 |
| typed todo（claimed_by/continuation_policy/excluded_agents/required_write_scopes） | workflow 实例文件（预期行为→判据表→自测试） | 借鉴：**"todo succession 优先于状态膨胀"**——完成立即建下一个具体 todo，无后续必须写"为什么不用"；替代"执行完等 judge 现想下一步"的模糊衔接 |
| user gate（具体问题 + approve/reject/defer + resume contract） | 用户审批门（概念阶段）、judge 疑问 | 借鉴：judge 无法裁决时输出**结构化 gate 契约**（问题+允许决策+resume 只重读决策点），不是文本"请确认" |
| evidence（先记录后判定的两段式） | judge 用 trace 证据判断完成 | 借鉴：**judge 裁决本身作为 decision event 落盘**（独立事件类），trace 缺"裁决事件"类别 |
| quota（先判后跑 + spend 在 validated writeback 之后） | errHits 确定性验收 + 熔断（重复踩坑≥10 或 ≥5min 退出） | 借鉴：**迭代配额 + 先判后跑**——每轮 goal 迭代先问"本轮能不能跑/该跑哪类"，跑完验证后才算消耗；比 errHits 熔断更早介入 |
| bounded turn（max_turns 硬约束 + 耗尽强制 REPLAN） | 单次 goal 迭代无显式 turn 预算 | 借鉴：给 todo/目标设 max_turns，耗尽后**强制 replan 一轮再继续**，比直接熔断退出多一次自我修正 |
| long-task cadence（交付粒度分类 + thin_progress 检测） | **主 agent 一测就陷入小修小补的痛点** | **最直接对症药**：按交付粒度（status_only/single_surface/artifact+validation/milestone）检测连续小步 → 强制 widen；比时间计数更准 |
| handoff（结构化字段 + evidence_refs + unresolved_decisions） | `.mypi/handoff.md` 交接笔记（自由文本） | 借鉴：handoff 增加 `evidence_refs`（指向 trace run_id）+ `unresolved_decisions` 结构 |
| event ledger（append-only + 事件分类 work/decision/accounting/evidence） | trace 系统（conversations/span + events/ 原始事件） | 借鉴：**给 events 加事件类别**，judge 裁决/审批/quota 消耗独立落盘，review 可区分"谁干了什么"与"谁裁决了什么" |
| peer agents + claim/lease（idempotency_key fence） | 主 agent 观测 + 大脑执行 + judge 裁决（单执行体） | 借鉴：claim/lease 语义用于 **subagent-bridge 通用化**——任务显式 claim（谁在干）+ 完成提交证据后释放 |
| supervisor（proposal-only 监督契约） | steer mcp（监督纠偏） | 借鉴：**steer 消息走 "proposal + receipt" 契约**——先落盘决策事件，被管会话 ACK 才算执行，避免"提醒发了但对方没看见" |
| interaction_contract / TurnEnvelope（每轮机器可读行为契约） | ACP 协议事件 / goal loop 信封 | 借鉴：goal 信封加 **interaction mode 字段**（delivery/gate-wait/monitor），judge 按 mode 检查对应判据 |
| session-runtime adapter（compact 控制投影，不建第二事件存储） | openhands-client 壳 + trace 记录端 | 借鉴：原始事件是事实源（我们已做对）；补**投影层**——聚合出 compact run projection 供 judge/主 agent 消费，避免每轮读原始 trace |

## 最值得借鉴的 5 个设计（含用户观点修正）

> **⚠️ 用户观点修正（2026-08-12）**：本文初版把"纯控制面不做执行"归为"不适合借鉴"，理由是"我们是真正把 agent 跑起来的产品，照搬会拆散执行闭环"。**用户明确纠正**："跑出来原项目已经做到了，但是反复踩坑就是因为没做好'纯控制面不做执行'的控制。"——即执行能力已不是问题，问题恰在**控制面不纯**（状态混在命令里、判定权散落、裁决不落盘、试错无门控）。因此 **"控制面与执行面严格分离、控制面只做状态治理"正是本项目最该吸收的核心哲学**，下述 5 点都是它的落地形态。

### 1. quota should-run 门控 + interaction_contract（先判后跑，替代事后熔断）
- 每次自动 turn 先跑 `quota should-run` → 机器可读 interaction_contract（bounded_delivery / user_gate / await_evidence / monitor_quiet_skip / autonomous_replan / repair），agent 只能按契约行动；spend 只发生在 validated writeback 之后，静默跳过不花销
- **本项目吸收**：goal 循环每轮迭代前加确定性门「本轮模式」= delivery / judge_wait / evidence_wait / quiet / repair；跑完 judge 验证通过才计入配额，无进展判定不消耗——把 errHits 熔断从"跑挂了计数"提前为"开跑前定行为"

### 2. BoundedTurnBudget + long-task-cadence 交付粒度检测（直接解决"小修小补无限试错"）
- 硬约束：max_turns 耗尽 → 强制 REPLAN；软引导：按交付粒度分类统计连续小步 streak → `thin_progress+widen`；handoff delivery contract 要求 coherent artifact + targeted validation + state writeback + must_advance/avoid 清单
- **本项目吸收**：把"重复踩坑≥10 或 ≥5min"升级为**交付粒度计数**——每轮 judge 判定该轮交付粒度（status_only/artifact_only/artifact+validation/milestone）；连续 3-5 轮低于"artifact+validation"→ 下一轮强制完整产物 + 验证 + 写回或写 blocker。**粒度比时间计数准**：短而有效的修复不该被熔断，长而空转的轮次该被抓住（墙钟时间不应是主判据）

### 3. 证据两段式：先记事件、后判定，裁决本身是 decision event
- observation 不是 transition；provider receipt 不是 accepted progress，必须 capability 校验 + kernel 提交；事件按 work/decision/accounting/evidence 四类入 append-only ledger，当前状态是投影；judge 有 typed 结果（validated_progress vs validated_completion，失败类一等）；终局靠 goal frontier 证明"全部 todo 收敛 + no_followup 意图"
- **本项目吸收**：① judge 裁决结果（完成/进展/失败类别 + 理由 + 引用 trace run_id）作为 **decision event** 落盘，与 work events 分开——review 聚合器可直接问"哪个 run 被谁怎么裁决了"；② judge 判定增加 typed 失败类（host_failure/validation_failed/writeback_failed），失败类走 repair 路由

### 4. 用户 gate 契约化：具体问题 + resume 只重读决策点
- gate 是带 `operator_question`（具体问题）+ `choices`（approve/reject/defer）+ resume contract 的机器契约；resume 时 `decision_point_rebase_only`（只重读决策点权威状态，不恢复整个 worktree）
- **本项目吸收**：judge 无法裁决时输出结构化 gate（问题 + 允许决策集 + resume 校验规则）；用户批准后大脑 resume 不回放整个会话（配合我们已有的上下文压缩），只重读"goal 当前状态 + 相关 trace 窗口"

### 5. supervisor 的 proposal-only 监督契约（steer 的硬化版本）
- 监督者与被监督者平权，只能产出 typed decision（observe/inject/handoff/discard），每个 kind 声明所需 host capability；**durable proposal 必须 + host receipt 才视为已执行**；输入是 read-only 观察包（claim/证据新鲜度/blocker/workspace 状态），**不读原始 transcript**
- **本项目吸收**：steer mcp 增加契约字段——steer 消息 = proposal（带 reason_codes + evidence_refs），小脑 ACK 后记为"已交付"；声明所需 ACP 能力（如 session_message_injection），无能力时不执行；steer 输入从"主 agent 记忆"改为从 **trace 投影读取**

## 不适合借鉴的（或需谨慎的）

1. **极重的状态机器**：LoopX control_plane 十多个子模块、上百个 smoke。tiny agent 全套复制会变维护负担——只吸收"判据可机检"的少数机制（预算、粒度检测、typed 事件），不复制状态层级
2. **public/private 边界与 redaction 机器**：LoopX 因对外发布产物做了大量证据清洗（public-safe/路径脱敏）。我们是私有工具，全套 redaction 是负资产；但"compact evidence 只存指针不存原始日志"的原则值得保留（控制 trace 体积）
3. **"Keep the judgment human"的强人类在场假设**：LoopX 假设活跃 operator 持续做 gate/reward 判断。我们 goal 闭环偏自主（主 agent 观测 + judge 裁决，人类只在例外介入）——照搬"每个里程碑都要人审"会拖慢闭环；但"不要让 agent 空转、也不要让人从聊天历史重新发现重要 gate"的教训要记住
4. **Python CLI-first 集成形态**：LoopX 靠 CLI 命令 + heartbeat prompt 协调 runtime，ACP 只做评测桥。我们走 ACP + MCP 工具面，控制通道更强——不必回头学 CLI 解析式集成
5. **"完全不碰执行"的绝对化**：我们仍需执行闭环（goal loop/judge/steer/trace 落地），吸收的是"控制面状态治理"的哲学，不是把执行全部外包

## 结论 / 与本项目的相关性

**LoopX 是本项目"反复踩坑"的解药方向**——它的核心命题与用户对本项目病灶的判断完全一致：**坑不在执行，在控制面不纯**。原项目已经把 agent 跑起来了，反复踩坑（goal 状态混乱、judge 越权、steer 无法确认送达、测试陷入小修小补、裁决不落盘）都是"控制面没做好"的症状。

三个最高优先级吸收点（侵入量小、对症）：
1. **先判后跑的 quota 门控**——goal 每轮迭代前定行为契约，跑完验证才算消耗（替代/增强现有 errHits 熔断）
2. **交付粒度检测**——防"小修小补无限试错"从时间计数升级为粒度分类（直接对齐用户多次强调的测试纪律）
3. **裁决作为 decision event 落盘**——judge/steer/审批都落盘为独立事件类，trace review 可回看"谁裁决了什么"（补齐 trace 消费语义）

次要吸收：goal 状态与执行会话解耦、handoff 结构化（evidence_refs + unresolved_decisions）、steer 走 proposal+receipt 契约、gate 契约化（resume 只重读决策点）。

> 后续动作建议：以上吸收点进入 roadmap 讨论（plan 形式），先定优先级再实现——不一次全做，避免把 tiny agent 变重。
