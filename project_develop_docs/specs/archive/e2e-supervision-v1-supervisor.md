# e2e 监督机制规格（主 agent 监督者 + e2e MCP 工具面约束）

> 归档日期: 2026-08-07（v1 监督者定位被 v2 观测者定位取代——裁判职责抽离，见 `../computer-use/e2e-supervision.md` v2）
> 创建日期: 2026-08-07 08:21
> 场景: 大脑闭环（cu_* 驱动小脑 + 复盘迭代）需要主 agent 监督（观察/介入/收结论），但主 agent 工具面未约束（可直接调 cu_*/screen_* 越权）——用户拍板：**主 agent = 监督者，e2e MCP = 监督工具面（约束工具面），skill = 监督指南**，按角色隔离职责

## 业务场景

大脑（壳内被管 agent）自主闭环（写 workflow → 驱动小脑 → 观察 → 复盘 → 迭代）完成 goal，主 agent **只监督不执行**——但监督行为要程序化约束：主 agent 只能经 **e2e MCP 监督工具**（观察/介入/收结论），不能直接调 cu_*（代大脑闭环）或 screen_*（坑 34 越权）。**约束工具面 = 主 agent 会话只挂 e2e MCP**，职责隔离程序化。

**痛点**：无约束时主 agent 可能越权（直接调 cu_*/screen_* 干预闭环/操作屏幕）——角色边界靠自觉（软约束，坑 54）。e2e MCP 把"主 agent 是监督者"从 skill 文字约束变成**工具面程序约束**。

## 约束

- 主 agent 监督大脑**只能用 e2e 工具**（e2e_observe / e2e_intervene / e2e_result）——看不到 cu_*/screen_*
- 大脑用 brain-control cu_* 做闭环（大脑工具面不变）
- e2e MCP 是主 agent 侧挂载（.kimi-code/mcp.json 或 mcp 配置），非大脑会话
- 兜底不变：主 agent cron + check-stall（A1 定案）

## 核心决策（用户拍板记录）

| 决策 | 内容 | 理由（用户原话/讨论结论） | 落点 |
|------|------|--------------------------|------|
| 主 agent 角色 | **监督者**——监督大脑完成 goal，不做闭环本身 | "skill说明主agent是监督者 监督大脑完成某个goal" | §角色分层 |
| e2e MCP 定位 | **主 agent 的监督工具面**（非大脑 goal 接口） | "然后只能使用e2e工具进行监督 约束工具面"——主 agent 是 e2e 工具使用主体 | §e2e MCP 接口 |
| 约束方式 | 主 agent 会话只挂 e2e MCP（工具面约束程序化） | 坑 54：消灭犯错形态（越权形态 = 主 agent 有 cu_*/screen_* 工具——移除） | §工具面约束 |
| 闭环归属 | 大脑用 brain-control cu_* 做闭环（不改为 e2e MCP） | 大脑工具面 = 业务层（cu_*），主 agent 工具面 = 监督层（e2e_*）——角色隔离 | §角色分层 |
| skill 定位 | 主 agent 监督指南（角色/流程/工具面约束/兜底） | skill = 知识（告诉 LLM 怎么做监督） | §skill |

## 角色-工具面分层

```
主 agent（监督者）──▶ e2e MCP（监督工具面：e2e_observe / e2e_intervene / e2e_result）
    │                  只挂 e2e MCP——看不到 cu_*/screen_*（约束工具面）
    │  brain_spawn（建大脑给 goal）
    ▼
大脑（闭环执行者）──▶ brain-control cu_*（cu_run / cu_get_events / cu_review / cu_abort）
    │                  大脑自主闭环（写 workflow → 驱动小脑 → 观察 → 复盘 → 迭代）
    ▼
小脑（执行者）──────▶ screen-tools screen_*（感知/操作）
```

**主 agent 监督流程**：`service start` → `brain_spawn`（注入 goal + 验收标准）→ `e2e_observe` 周期看大脑进度 → 停滞/超时 `e2e_intervene`（中止/重新 spawn）→ `e2e_result` 收结论 → `service stop`。兜底：cron + check-stall（空闲唤醒判停滞）。

## e2e MCP 接口定义（主 agent 监督工具，唯一工具面）

| 工具 | 参数 | 返回 | 语义 |
|------|------|------|------|
| `e2e_spawn` | goal（任务描述）+ 验收标准 + workDir（可选） | 大脑会话 id | **建大脑会话给 goal**（封装 brain_spawn——主 agent 不直接挂 brain-control，看不到 cu_*） |
| `e2e_observe` | goalId（可选，默认最近大脑会话） | 进度快照：阶段 / 迭代次数 / 最近信号（errHits/停滞）/ workflow 版本 / 是否停滞 | 确定性观察（无副作用） |
| `e2e_intervene` | action（abort / respawn / finish）+ reason | 结果 | 介入：中止大脑 / 重新 spawn / 强制收尾——监督权 |
| `e2e_result` | goalId（可选） | 最终结论：errHits / 证据 / 复盘摘要（goal_memory 落盘确认） | 收结论（确定性验收字段） |

**约束**：主 agent **只挂 e2e MCP**（不挂 brain-control）——cu_*/screen_* 全部不可见（越权形态消灭）。e2e MCP 内部封装 brain_*（spawn/observe/intervene）+ 壳 REST（会话状态/结论）+ goal_memory 读（复盘确认）。

## skill（主 agent 监督指南）

`computer-use-screen-operator` 升级为**监督者定位**（或新增 e2e-supervisor skill）：
- 角色：**监督者，不是执行者**——大脑执行闭环，小脑执行 workflow
- 流程：service start → brain_spawn（给 goal）→ e2e 工具监督（observe/intervene）→ e2e_result 收结论 → service stop
- 工具面约束：**只能用 e2e 工具**（不直接调 cu_*/screen_*——坑 34）
- 兜底：cron + check-stall

## 成功标准

- [ ] 主 agent 会话工具面**只含 e2e MCP**（e2e_spawn/observe/intervene/result——无 brain-control 的 cu_*/brain_*，无 screen_*）——越权形态消灭
- [ ] `e2e_spawn` 建大脑会话给 goal（封装 brain_spawn）
- [ ] `e2e_observe` 返回大脑闭环确定性快照（阶段/迭代/信号/停滞）
- [ ] `e2e_intervene` 可中止/重 spawn 大脑（监督权）
- [ ] `e2e_result` 返回结论（errHits + 复盘落盘确认）
- [ ] skill 说明监督者角色 + 工具面约束（主 agent 读 skill 知道只用 e2e 工具）
- [ ] e2e 闭环跑通（大脑 cu_* 闭环 + 主 agent e2e_* 监督 → errHits 非空）

## 待办/开放问题

- e2e MCP 与 brain-control 的关系：独立 MCP server（主 agent 挂）还是 brain-control 扩展（主 agent 侧多挂 e2e_*）？——倾向独立（主 agent 工具面纯净 = 只 e2e_*）
- e2e_observe 的"大脑进度"信息源：壳 REST（会话状态）+ 壳事件（阶段汇报）——与 brain_observe 复用
- skill 升级 vs 新增：computer-use-screen-operator 升级为监督者定位（避免两份）
