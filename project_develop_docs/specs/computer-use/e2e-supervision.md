# e2e 观测机制规格（主 agent 观测者 + 裁判职责抽离 + e2e MCP 工具面约束）

> 创建日期: 2026-08-07 08:21
> 修订日期: 2026-08-07（v2 观测者定位——依据 goal API 消费矩阵研究 + 官方 goal 文档，核心结论：裁判职责抽离，主 agent 只观测）
> 场景: 大脑闭环（cu_* 驱动小脑 + 复盘迭代）完成 goal，主 agent 从"监督者（判停滞介入）"改为**观测者（只和用户一起看，用户叫停才介入）**——裁判职责抽离给官方 goal 循环 + errHits 确定性程序，e2e MCP = 观测工具面（约束工具面）

## 业务场景

大脑（agent-server 内被管 agent）自主闭环（写 workflow → 驱动小脑 → 观察 → 复盘 → 迭代）完成 goal。主 agent **不执行、不裁判、只观测**：和用户一起看进度，仅在用户叫停时介入终止。**约束工具面 = 主 agent 会话只挂 e2e MCP**，职责隔离程序化。

**v1 → v2 变更依据**（研究 `research/2026-08-07-0930-openhands-goal-api-logic.md` §9.5 + `research/2026-08-07-0952-openhands-goal-docs.md`）：
- **裁判不能下场动手**是官方 goal 设计准则（audit vs driver 分离）——主 agent 兼任裁判 = 双重身份（开发/裁判）切换靠自觉 = 弱约束
- **官方 goal 已内建裁判循环**（judge_goal 审结果判完成）+ **mypi errHits 确定性验收**——裁判职责程序化，不需要主 agent 承担
- **用户优先打断是官方协议语义**（官方文档原文："A normal user message interrupts the active goal... user take control without losing the goal state"）——支持"主 agent 只观测、用户叫停才介入"

## 功能范围

### 什么要做

- e2e MCP 4 工具（`e2e_spawn` / `e2e_observe` / `e2e_intervene` / `e2e_result`），内部封装官方 goal 端点 + agent-server REST + goal_memory 读
- 主 agent 会话工具面**只挂 e2e MCP**（看不到 cu_*/screen_*）——越权形态程序化消灭
- skill（computer-use-screen-operator）升级为观测者定位
- e2e 闭环跑通：大脑 cu_* 闭环 + 官方 goal 裁判 + errHits 确定性验收 → errHits 非空

### 什么不做（Out of Scope，必填）

- **不做主 agent 自主判停滞/介入**——v1 的 check-stall 语义删除；停滞判定归官方 goal 循环（PAUSED/ERROR/STUCK 早停），主 agent cron 只做空闲唤醒提醒
- **不改造大脑工具面**——大脑仍用 brain-control cu_* 闭环，不改挂 e2e MCP
- **不实现新裁判逻辑**——裁判 = 官方 judge_goal + errHits 程序，mypi 侧只读不写
- **不改造小脑**——screen-tools screen_* 不变
- **不做 goal 状态机业务逻辑**——官方 GoalController 已管，mypi 不重复实现

## 约束

- 主 agent 观测大脑**只能用 e2e 工具**（e2e_observe / e2e_intervene / e2e_result）——看不到 cu_*/screen_*
- 大脑用 brain-control cu_* 做闭环（大脑工具面不变）
- e2e MCP 是主 agent 侧挂载（.kimi-code/mcp.json 或 mcp 配置），非大脑会话
- **兜底调整**：v1 的"主 agent cron + check-stall 判停滞"——停滞判定归**官方 goal 循环**（PAUSED/ERROR/STUCK 早停），主 agent cron 降级为"空闲唤醒提醒用户看进度"（不再自主判停滞介入）

## 落地登记（2026-08-12 约束 2：主 agent 挂载 e2e MCP——从"应然"到"接线"）

> 背景：调研确认 spec 的"主 agent 只挂 e2e MCP"（越权形态程序化消灭）**代码未接线**——e2e-mcp 有实现（4 工具 + http 入口）但 service 不托管、主 agent 无 mcp.json。用户拍板主 agent = kimi code（用户对话端），走原项目路线落地。

| 项 | 落地内容 | 状态 |
|----|---------|------|
| e2e-mcp 服务托管 | `built-in-cli/service/service-manager.ts` 加 e2e-mcp 服务定义（:8126 + `OH_BASE_URL`/`OH_PROJECT_ROOT` env——**本阶段不注入 `OH_BRAIN_MCP_CONFIG`**，那是约束 1（大脑挂 brain-link）的事，约束 2 只保证 e2e-mcp 作为观测通道被托管） | 待实施（plan 33） |
| 主 agent 挂载 | 项目根建 `.kimi-code/mcp.json`：`{"mcpServers": {"e2e": {"transport": "http", "url": "http://127.0.0.1:8126/mcp"}}}`（对齐原项目项目级 `.kimi-code/mcp.json`，参考源 = MYPI_REF——项目级配置，不污染用户全局） | 待实施（plan 33） |
| 主 agent 工具面隔离 | 挂载后主 agent（kimi code）会话可见 e2e_* 4 工具——cu_*/screen_* 仍不可见（挂载层消灭越权形态） | 待实施（plan 33） |

> **术语对齐**：原项目 env 注入 `brain-control`（旧命名）；本项目术语表禁用 `brain-control`，统一 **brain-link / cu_***（约束 1 落地时注入 `OH_BRAIN_MCP_CONFIG` 指向 brain-link）。

## 落地登记（2026-08-12 约束 1：大脑挂 brain-link + 小脑 screen_* 白名单——双会话 MCP 接线）

> 背景：约束 2（e2e-mcp 托管）落地后，大脑闭环仍缺两段接线：① 大脑会话（e2e_spawn 建）应挂 brain-link（cu_* 工具面）才能驱动小脑——`OH_BRAIN_MCP_CONFIG` 可配但 service 未注入；② 小脑会话（cu_run 建）应挂 screen-tools（screen_* 白名单）禁 bash 作弊——`OH_CEREBELLUM_MCP_CONFIG` 可配但默认空（types.ts 注释"screen 未移植"已过时，screen-tools 已托管 8123）。用户拍板先做约束 2 严格对齐原项目，本轮做约束 1。

| 项 | 落地内容 | 状态 |
|----|---------|------|
| brain-link 服务托管 | `service-manager.ts` 加 brain-link 服务定义（:8125 + `OH_BASE_URL`/`OH_PROJECT_ROOT`/`OH_CEREBELLUM_MCP_CONFIG` env——brain-link.ts **已有 http 入口** `--http`（默认 8125），只缺 service 托管 + env 接线） | 已完成（plan 34） |
| 大脑挂 brain-link | e2e-mcp 服务定义 env 加 `OH_BRAIN_MCP_CONFIG` = `{"mcpServers":{"brain_link":{"transport":"http","url":"http://127.0.0.1:8125/mcp"}}}`——e2e_spawn 建大脑会话经 `agent_settings.mcp_config` 挂 cu_* 工具面（e2e-mcp.ts `createBrainClient` 已读该 env，只缺注入） | 已完成（plan 34） |
| 小脑 screen_* 白名单 | brain-link 服务定义 env 加 `OH_CEREBELLUM_MCP_CONFIG` = `{"mcpServers":{"screen_tools":{"transport":"http","url":"http://127.0.0.1:8123/mcp"}}}`——cu_run 建小脑会话只挂 screen_* 工具（屏幕操作），无 bash（坑 2/34：小脑必须屏幕操作，禁脚本作弊） | 已完成（plan 34） |
| 类型注释同步 | `src/openhands-tools/types.ts` 注释"screen 未移植默认不设"过时——screen-tools 已托管 8123，env 由 service 注入 | 已完成（plan 34） |

> **env 语义**：`OH_BRAIN_MCP_CONFIG`（e2e-mcp 进程读，注入**大脑**会话）/ `OH_CEREBELLUM_MCP_CONFIG`（brain-link 进程读，注入**小脑**会话）——都是"下一级会话挂 MCP"的注入。

## 落地登记（2026-08-12 约束 3：Bash 门控 + 三分屏环境准备——agent-server 层门控 + SessionStart hook）

> 背景：约束 1/2 落地后（大脑挂 brain-link + 主 agent 观测工具面），约束 3 仍缺两部分——**① Bash 门控**（大脑/小脑物理禁 bash——用户："大脑不应该自己决策点开左下角 vscode 图标打开吗 或许只有禁用才能彻底根除走捷径行为"）；**② 三分屏环境准备**（spec 决策 5 已拍板机制：SessionStart hook + 环境文件 + AGENTS 注入）。**Bash 门控方案沿革（2026-08-12 源码取证 + 集成验证实证终局）**：
> - **初版（agent-server回调门控）**：`acp_session_mode=manual` → kimi policy 链兜底 `FallbackAsk` → 发 `request_permission` → agent-server `_OpenHandsACPBridge.request_permission` 回调门控（approval-gate monkey-patch：Bash reject / 白名单 approve）——**集成验证一度误判失败**（yolo 模式 kimi 不发 request_permission）。
> - **真相（2026-08-12 小实验 + 源码取证）**：yolo 模式 `yolo-mode-approve` 直接 approve，kimi 不发 request_permission（wire 铁证）——**但 manual 模式 kimi 产 ask + 发 request_permission + agent-server回调被调**（CALLED 日志实证）。初版 patch `_tool_name` 只提取 `name/tool`，而agent-server回调收到 ACP SDK `ToolCallUpdate`（字段 `title`/`raw_input`，无 name/tool）→ 提取空 → pass → auto-approve 放行。**修复 `_tool_name`/`_layout_reject` 支持 title/raw_input 后，Bash 被 reject**（端到端铁证：`raw_output: "Tool "Bash" was not run because the approval request was cancelled."`）。
> - **定版 = per-run 会话级注入 + approval-gate agent-server回调**：openhands 建大脑/小脑会话传 `sessionMode: "default"`（ACP modeId → `acpModeToToggles('default').permission = manual`）→ kimi 会话走审批流 + approval-gate agent-server回调三态门控（Bash reject / 白名单 screen_* approve / 其他放行）。**主 agent 独立会话不传 sessionMode 保持 yolo——无需改全局 config**（2026-08-12 端到端铁证：yolo config 下 sessionMode=default 注入仍生效）。**官方文档佐证**：`session/request_permission` 标"是"（[kimi acp 参考](https://www.kimi.com/code/docs/kimi-code-cli/reference/kimi-acp.html)）。
> - 三分屏部分：config.toml 只加载用户级（源码取证），hook 注册走用户级 config.toml（既有先例：PreToolUse test-guard + Stop compliance-self-check 已注册）。

| 项 | 落地内容 | 状态 |
|----|---------|------|
| **Bash 门控（per-run 注入）** | openhands 建大脑/小脑会话传 `sessionMode: "default"`（transport sessionMode → `acp_session_mode` → `set_session_mode('default')`（acp_agent.py:2919）→ kimi `setMode('default')` → `setPermission(manual)`）——**yolo config 下仍生效**（端到端铁证：`Tool "Bash" was not run because the approval request was cancelled.`）；**主 agent 不受影响**，无需改全局 config | ✅ 已验证（plan 35：yolo config + sessionMode=default → Bash reject） |
| **Bash 门控（agent-server回调，approval-gate）** | agent-server 启动 wrapper exec monkey-patch `_OpenHandsACPBridge.request_permission`——三态门控（布局保护/Bash reject + 白名单 approve）。**`_tool_name`/`_layout_reject` 支持 ACP `ToolCallUpdate`（title/raw_input 提取）**——2026-08-12 集成验证修复 | ✅ 已实现 + 集成验证（manual 会话 Bash reject，`raw_output` cancelled 铁证） |
| 环境文件 | 新增 `.mypi/goal_memory/env.md`（用户最新指示模板——三分屏义务 + 环境准备要求 + 用户优先级占位；用户随时改，每次大脑启动 hook 重读） | 已完成（plan 35） |
| SessionStart hook 脚本 | 新增 `.agents/hooks/session-start-env/handler.mjs`：workDir 项目检测（env.md 存在）→ 读 env.md → 渲染 AGENTS.md 专属节「大脑环境指示（hook 维护）」→ 幂等更新项目根 AGENTS.md（内容相同跳过写入，防 git 工作区脏） | 已完成（plan 35） |
| hook 注册 | 用户级 `~/.kimi-code/config.toml` 加 `[[hooks]] event="SessionStart"`（kimi acp 只加载用户级 config——源码取证；脚本 workDir 项目检测防污染其他项目） | 已完成（plan 35） |
| 大脑闭环指令 | `e2e-mcp.ts` GOAL_INSTRUCTION_TEMPLATE 加回「环境准备（三分屏）」段（大脑闭环第一义务：确认 env.md 已注入 + 三分屏就位——**小脑 screen_* 点图标启动操作面**（无 bash 捷径），主 agent 不碰屏幕坑 34） | 已完成（plan 35） |

> **三分屏定义（2026-08-08 用户定）**：屏 1 kimi 终端（主 agent 用户控制面）/ 屏 2 brain-dashboard 观测页（8124）/ 屏 3 VS Code 操作面（小脑实际操作，屏 3 不动防干扰 OCR）——三屏可见是用户能看到执行过程的前提（人类观察需要）；三分屏搭建归大脑 goal 流程（**小脑 screen_* 执行——点左下角 VS Code 图标等用户路径**，Bash 门控从物理上杜绝脚本捷径），主 agent 保持观测者不碰屏幕。

## 核心决策（用户拍板记录）

| 决策 | 内容 | 理由（用户原话/讨论结论） | 落点 |
|------|------|--------------------------|------|
| 主 agent 角色 | **观测者**——只和用户一起观测，不裁判不执行（v2 修订） | "主 agent 和我一起观测所有现象 只有在开发的时候终止goal行为 其他的时候主 agent 只和用户一起观察"——主 agent 兼任裁判靠自觉 = 弱约束，裁判职责抽离 | §角色分层 |
| 裁判职责 | **抽离给官方 goal 循环 + errHits 确定性程序**（v2 修订） | "e2e api 更像是 judge_goal"——官方已内建 judge_goal 裁判循环，mypi 叠加 errHits 确定性验收，主 agent 不承担裁判判断 | §裁判职责抽离 |
| 用户优先 | **用户叫停才介入**（v2 修订） | 官方文档："normal user message interrupts the active goal"——用户优先打断是官方语义；主 agent 只在用户要开发/终止时行动 | §e2e MCP 接口 |
| e2e MCP 定位 | **主 agent 的观测工具面**（非裁判工具面，v2 修订） | "然后只能使用e2e工具进行监督 约束工具面"——主 agent 是 e2e 工具使用主体，但工具语义从"监督"收窄为"观测 + 用户叫停时终止" | §e2e MCP 接口 |
| 约束方式 | 主 agent 会话只挂 e2e MCP（工具面约束程序化） | 坑 54：消灭犯错形态（越权形态 = 主 agent 有 cu_*/screen_* 工具——移除） | §工具面约束 |
| 闭环归属 | 大脑用 brain-control cu_* 做闭环（不改为 e2e MCP） | 大脑工具面 = 业务层（cu_*），主 agent 工具面 = 观测层（e2e_*）——角色隔离 | §角色分层 |
| skill 定位 | 主 agent 观测指南（角色/流程/工具面约束/兜底） | skill = 知识（告诉 LLM 怎么做观测） | §skill |
| 任务开始机制 | **SessionStart hook + 环境文件 + AGENTS 注入**（2026-08-08 用户定） | "创建时注入任务开始时执行的机制 大脑重启时重新检查环境文件 环境文件里有用户最新的指示"——objective 是 user 消息，大脑把环境准备当"可权衡的一步"（两轮 e2e 实证：读了 0a 但零布局）；kimi 原生 SessionStart hook（startup/resume 触发，已实证 kimi acp 会话执行）读环境文件 → 写入 AGENTS.md → kimi 检测变化自动重载注入 system prompt | §大脑任务开始机制 |

## 决策过程（wayfinder 内化：v1 监督者 → v2 观测者的决策地图）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 主 agent 角色 | 监督者（v1）vs 观测者（v2） | **观测者** | 主 agent 兼任裁判 = 双重身份（开发/裁判）切换靠自觉 = 弱约束；官方 goal 已内建 judge_goal 裁判循环，裁判职责可程序化，主 agent 该退出裁判位 |
| 2 | 裁判归属 | 主 agent 判停滞 vs 官方 goal 循环 + errHits | **抽离给官方 + errHits** | "e2e api 更像是 judge_goal"——官方已内建裁判（audit vs driver 分离准则），mypi 叠加 errHits 确定性验收比 LLM 裁判便宜可靠 |
| 3 | 介入触发 | 主 agent 自主介入（v1）vs 用户叫停才介入（v2） | **用户叫停才介入** | 官方文档原文："A normal user message interrupts the active goal... user take control without losing the goal state"——用户优先打断是官方协议语义，主 agent 只在用户要开发/终止时行动 |
| 4 | 主 agent cron | 判停滞介入（v1）vs 空闲唤醒提醒（v2） | **空闲唤醒提醒** | 停滞判定已归官方 goal 循环（PAUSED/ERROR/STUCK 早停），cron 若再自主介入 = 裁判职责残留，降级为提醒用户看进度 |
| 5 | 环境准备约束 | 工具门（cu_env_check 硬前提）vs 身份级注入（system prompt）vs SessionStart hook 机制 | **SessionStart hook + 环境文件 + AGENTS 注入** | "出发点就错了"——用户要的不是机械锁（工具门），是"任务开始执行的机制"（创建时注入，重启时重读环境文件）；SessionStart hook（kimi 原生，startup/resume 触发，已实证 kimi acp 执行）是任务开始机制，环境文件 = 用户最新指示（动态），AGENTS.md = 注入通道 |

## 角色-工具面分层（v2 修订，plan 53 后更新）

```
主 agent（观测者）──▶ e2e MCP（观测工具面：e2e_observe / e2e_events / e2e_intervene / e2e_result / e2e_steer）
    │                  只挂 e2e MCP——看不到 cu_*/screen_*（约束工具面）
    │                  e2e_spawn（建大脑给 goal，方案 C 纯注入驱动——弃官方 goal 循环，plan 53 Step 8）
    │                  ⚠️ 只观测 + 用户叫停才介入（不自主判停滞）
    ▼
大脑（闭环执行者）──▶ brain-link cu_*（cu_act / cu_status / cu_get_events / cu_trace）
    │                  大脑自主闭环（决策下一步 → cu_act 单动作下发 → 被注入唤醒 → 复盘 → 迭代）
    ▼
小脑（纯执行器）──────▶ screen-tools screen_*（感知/操作）——brain-link 直调（Step 15 确定性执行，不经小脑 LLM）
    ▼
裁判（程序化）──────▶ errHits 确定性验收 + 大脑自主判断（结论 JSON）——抽离出主 agent
```

**主 agent 观测流程（v2 + plan 53）**：`service start` → `e2e_spawn`（注入 goal + 验收标准，方案 C 纯注入驱动）→ **和用户一起 `e2e_observe` 看进度**（不自主判停滞）→ **用户叫停时 `e2e_intervene`**（stop_goal 命令链 / abort / finish）→ 主 agent 纠偏走 `e2e_steer`（run=false 纯入队，不打断）→ `e2e_result` 收结论（程序判定 errHits）→ `service stop`。停滞判定归大脑自主判断 + hook 事件驱动（无官方 goal 循环），主 agent cron 只做空闲唤醒提醒。

## 裁判职责抽离（v2 新增，核心）

**主 agent 不再承担裁判判断**——裁判 = 官方 goal 循环（judge_goal）+ errHits 确定性程序：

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

**为什么这是"确定性工程 × Agent 混合驱动"的彻底版**：裁判 = 确定性工程（程序 judge_goal + errHits），主 agent = Agent 观测者（不承担裁判判断）——约束不再靠主 agent 自觉，靠程序。

## e2e MCP 接口定义（v2 修订：观测 + 用户叫停终止）

| 工具 | 参数 | 返回 | 语义（v2） |
|------|------|------|-----------|
| `e2e_spawn` | goal（任务描述）+ 验收标准 + workDir（可选） | 大脑会话 id | 建大脑会话给 goal（官方 goal 循环）——起点不变 |
| `e2e_observe` | goalId（可选，默认最近大脑会话） | 进度快照：会话状态 / 迭代次数 / goal 状态（官方 GoalStatus）/ 最近信号（errHits）/ 是否停滞 | **观测**（和用户一起看进度）——无副作用 |
| `e2e_intervene` | action（stop_goal / abort / finish）+ reason + instruction | 结果 | **仅用户叫停时终止**：stop_goal（官方 goal stop，可 resume）/ abort（弃会话）/ finish（收尾）。**不再有主 agent 自主介入语义** |
| `e2e_result` | goalId（可选） | 最终结论：官方 final_response + errHits 确定性验收 + goal_memory 复盘落盘确认 | **程序判定**（errHits 非空=完成），主 agent 只转达 |

**约束**：主 agent **只挂 e2e MCP**（不挂 brain-control）——cu_*/screen_* 全部不可见（越权形态消灭）。e2e MCP 内部封装官方 goal 端点（spawn/observe/stop/resume）+ agent-server REST（会话状态/结论）+ goal_memory 读（复盘确认）。

## 小脑形态（spec 依据，防误判"实现偏离"）

**小脑 = agent-server 内 ACPAgent 会话（带 session 的 kimi agent runtime），不是无 session 反射弧**——依据：
- `specs/computer-use/architecture.md` §1.1：「为什么 L3 叫小脑（不叫反射弧）」——L3 的感知→判断→动作**经过 LLM 语义理解**，长时间自动执行，不属于一次性反射
- `goal_runtime/SKILL.md`：「workflow 是给 screen-operator（小脑，agent-server 内 ACPAgent spawn 的 kimi agent runtime）的执行指引」

本轮验证实证：小脑会话 = ACPAgent（kimi acp）、**有 session**（379 事件连续执行）、执行 workflow 后 finished——**与 spec 一致**。

「无 session 反射弧（kimi -p 单次调用）」仅为 goal API 研究报告中的**可行性设想**（`research/2026-08-07-0930-openhands-goal-api-logic.md` §9 消费矩阵讨论），**未拍板、未进 spec**——不构成"实现偏离 spec"。

## 测试接缝（Seam，大功能必填）

在哪个边界测试——优先已有接缝、用最高接缝、越少越好：

- **最高接缝 = 端到端闭环**：大脑跑 workflow → `e2e_result` 返回 errHits 非空——唯一验收判据（对应成功标准最后一条）
- **官方 goal 端点层**（已有接缝，薄封装）：`POST /conversations/{id}/goal` + `GET /conversations/{id}/agent_final_response`——spawn/result 工具正确性在此测（curl 直连agent-server验证返回结构）
- **e2e MCP 工具面**（HTTP 契约）：`tools/list` 返回 4 个 e2e_* + 参数 schema——工具注册/参数校验在此测
- **agent-server REST**：会话状态/结论读取（e2e_observe / e2e_result 的信息源）

理想一个接缝（端到端闭环）；中间两层用于快速定位（工具层出错先查 tools/list 与 curl goal 端点，再进闭环）。

## skill（主 agent 观测指南，v2 修订）

`computer-use-screen-operator` 升级为**观测者定位**：
- 角色：**观测者，不是裁判、不是执行者**——大脑执行闭环，官方 goal 循环 + errHits 裁判，主 agent 只和用户一起看
- 流程：service start → e2e_spawn（给 goal，官方 goal 循环）→ **和用户一起 e2e_observe 看进度** → 用户叫停时 e2e_intervene → e2e_result 转达结论 → service stop
- 工具面约束：**只能用 e2e 工具**（不直接调 cu_*/screen_*——坑 34）
- **不自主判停滞介入**：停滞判定归官方 goal 循环早停；主 agent cron 只做空闲唤醒提醒用户看进度

## 成功标准

- [ ] 主 agent 会话工具面**只含 e2e MCP**（e2e_spawn/observe/intervene/result——无 brain-control 的 cu_*，无 screen_*）——越权形态消灭
- [ ] `e2e_spawn` 建大脑会话给 goal（官方 goal 循环）
- [ ] `e2e_observe` 返回进度快照（会话状态/goal 状态/errHits 信号/停滞）
- [ ] `e2e_intervene` **仅用户叫停时终止**（stop_goal/abort/finish）——无主 agent 自主介入语义
- [ ] `e2e_result` 返回结论（final_response + errHits 确定性验收 + 复盘落盘确认）
- [ ] 裁判职责抽离：主 agent 不承担裁判判断（判停滞归官方 goal 循环，验收归 errHits 程序）
- [ ] skill 说明观测者角色 + 工具面约束 + 不自主判停滞
- [ ] e2e 闭环跑通（大脑 cu_* 闭环 + 官方 goal 裁判 + errHits 验收 → errHits 非空）

## 待办/开放问题

- e2e_observe 的进度快照信息源：agent-server REST（会话状态）+ 官方 goal 状态事件（GoalStatus，含 verdict）+ agent-server 事件（阶段汇报）
- 主 agent cron 的语义变更：从"判停滞介入"改为"空闲唤醒提醒用户看进度"——cron prompt 怎么写
- skill 升级 vs 新增：computer-use-screen-operator 升级为观测者定位（避免两份）
