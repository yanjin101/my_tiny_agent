# my_tiny_agent

> 创建日期: 2026-08-08 09:10
> 场景: 规范驱动的 tiny agent 项目——迁移旧 mypi 的知识资产（AGENTS.md / skills / project_develop_docs / check 引擎），并按其设计原则（scope 原语）移植 agent 核心接口。旧项目保留原样作参考源。

## 定位

**规范驱动、资产复用的 tiny agent**。承载四样东西：**规范**（AGENTS.md）、**方法论**（`.agents/skills/`）、**文档资产**（`project_develop_docs/`）、**规范检查引擎**（`built-in-cli/check/`）；`src/` 为从旧 mypi agent 核心（参考源 = MYPI_REF）移植并按 Scope 原语解耦改造的可运行 agent 核心。

> 迁移历史：2026-08-08 用户拍板"尽量复制原项目资产，把原项目接口解耦做好，依据 agent.md 设计原则 scope 原语做重构移植"——agent 核心代码从参考源复制实现 + 解耦改造（取代早期"代码从零重写"约定，以用户最新决策为准）。

## 资产

| 路径 | 内容 |
|------|------|
| `AGENTS.md` | 项目工作指南（硬规则 / 结构树 / 机制设计哲学 / 模块生命周期 Scope 分类 / 参考源约定） |
| `.agents/skills/` | 按需加载的规范知识：develop-workflow / check / code-review / research / skill-solidify / agent-profiles / mypi-hooks |
| `project_develop_docs/` | 文档资产：specs（含 `specs/project/check.config.json` + `terminology.md`）/ designs / plans / research / audits / devlogs / dev-workflows / 维护流程 |
| `built-in-cli/check/` | 可移植项目规范检查 CLI（`@mypi/check`，零外部依赖）——`npm run check` 强制项目规范 |
| `src/` | agent 核心（Agent React Loop / 工具系统 / 会话与记忆 / hooks / TUI / 子 agent 运行时）+ OpenHands 消费层（src/openhands-client/），详见 `AGENTS.md` 结构树 |

## 架构要点（三级主体，屏幕操作型任务）

**主 agent → 大脑 → 小脑三级主体**，workflow 驱动**真实桌面操作**（源自旧 mypi 设计思想，2026-08-12 补录——迁移时遗漏，原项目 README 参考源）：

- **壳（agent-server）= 统一 agent 抽象**：被管会话生命周期 + ACP 进程 + 8 态状态机 + 事件流 + 工具审批
- **大脑 = 壳内被管会话（策略层）**：观察小脑执行 → 决策（续跑/中止/换分支）→ 复盘迭代 workflow；工具面 = brain-control（`cu_*`，控制小脑）
- **小脑 = 壳内被管会话（执行层）**：跑 workflow，**操作屏幕**；工具面 = **screen_* 白名单（只执行，无 bash/read）**
- **主 agent = 前台控制面**：管理大脑、转达结论，**不直接调 screen_***（坑 34）
- 大脑闭环：观察（cu_get_events 长轮询）→ 决策 → 复盘（cu_save_* 三写点沉淀 goal_memory，review skill 方法论）→ 迭代 workflow（版本化）

> **设计思想（为什么这样分层）**：屏幕操作是高频"感知→判断→动作"循环，若大脑直接做会被操作细节淹没上下文——小脑持有执行上下文（长时间低功耗跑），大脑只在升级/卡住时介入（控制面）。**小脑工具面白名单是硬约束**：只能屏幕操作、不能跑脚本——防止"作弊路径"（绕过真实桌面操作直接用脚本求结果）。端到端验证必须走小脑屏幕操作路径。

## openhands-client 状态机（agent 工作状态的抽象分类）

**本质**：openhands-client 的状态机（`src/openhands-client/state-machine.ts` + `types.ts` Status）**不是业务逻辑，是对 agent 工作状态的抽象分类**——把连续的工作过程离散为有限状态类别，作为状态持久化 / 转换校验 / 控制面决策的统一底座。

**7 态分类**（消费层 Status，大写别名）：

| 状态 | 语义（一类工作阶段） |
|------|---------------------|
| `IDLE` | 空闲，可接任务（run/goal 的起点） |
| `RUNNING` | 执行中（agent 正在跑一轮） |
| `PAUSED` | 暂停（可恢复） |
| `WAITING` | 等待审批（waiting_for_confirmation，工具权限 ask） |
| `STUCK` | 卡住（无进展，需介入/回退） |
| `FINISHED` | 完成（可重置接新任务） |
| `ERROR` | 出错（终止态） |

**机制**（为什么"分类"是底座）：
- **状态持久化**：`execution_status` 落盘 `engine.state`——跨进程/跨调用从文件恢复（每次工具调用新建 client，从 state 恢复上下文），不靠内存
- **转换校验**：`validateTransition` 程序化判定合法转换（如 `run` 要求 IDLE→RUNNING）——非法操作被状态机拦截（`CommandError`）
- **控制面决策依据**：命令合法性由状态机决定（`cu_run` 只对 IDLE、`cu_abort` 对 STUCK/WAITING → IDLE 且 RUNNING → PAUSED——plan 36 决策 6：大脑能停 running 小脑、`cu_resume` 只对 PAUSED/WAITING/STUCK）——控制面命令 = "状态机允许的转换"

**意义**：大脑/小脑会话（壳内被管会话）的连续工作被状态机抽象为可观测、可恢复、可控制的状态分类——主 agent/大脑控制小脑的动作全部映射为状态转换（run/abort/resume/cleanup），杜绝"对任意状态做任意操作"的混乱。

## 壳侧审批门控（approval-gate，2026-08-12 接线结论）

**定位**：约束大脑/小脑（kimi ACP 子进程）的 built-in 工具（bash/read）。**Bash 沙箱门控**（大脑/小脑 bash 只允许 workspace 内文件读写——复盘迭代底座，其他 reject，plan 38）+ 布局保护 + 白名单秒批。模块 `src/openhands-client/approval-gate.ts`（曾用名 `acp-hook`，2026-08-12 改名）。

**接线结论（源码取证，2026-08-12）**——ACP 协议 wire 细节由 agent-server 壳内处理，消费层只定义审批决策：

```
kimi acp-server（大脑 runtime）                 agent-server 进程（壳）          消费层（本项目）
┌─────────────────────────────────┐           ┌──────────────────────────┐    ┌──────────────────────────┐
│ agent-core-v2 完整引擎           │           │ ACP client SDK           │    │ src/openhands-client/    │
│  └ permissionGate → policy 链   │           │  └ acp/client/router.py   │    │  approval-gate.ts        │
│    （default mode = manual，    │           │    自动路由               │    │  （审批决策定义：三态门控）│
│    Bash 不在 default-tool-approve│           │    session/request_permission │    │  ┌ 布局保护 → reject     │
│    → fallback-ask 无条件 ask）  │           │     → 调用                 │    │  ├ Bash → reject         │
│     ↓ ask                        │           │       _OpenHandsACPBridge. │    │  ├ 白名单 screen_* → approve│
│  interaction-bridge 发           │ ──ACP────▶ │       request_permission  │    │  └ 其他 → 放行            │
│  session/request_permission     │  stdio     │       （当前 auto-approve）│    │  （生成 patch 指令字符串）│
└─────────────────────────────────┘  JSON-RPC  └────────────┬─────────────┘    └──────────┬───────────────┘
                                                           │ monkey-patch 替换             │ 注入（service-manager
                                                           │ 进程内裁决（不经 ACP）        │ agent-server def 包装）
                                                           └──────────────────────────────┘
```

**关键结论**：
1. **kimi 侧权限链路完整**——不是"kimi 不支持 acp 审批"：policy 链 fallback-ask 保证任何工具必然产 ask，interaction-bridge 必然发 `session/request_permission`。
2. **壳侧唯一决策端 = `_OpenHandsACPBridge.request_permission` 回调**（`openhands-sdk/.../acp_agent.py:1410`，ACP client SDK `acp/client/router.py` 自动路由）——当前 openhands 实现**硬编码 auto-approve**，这是 Bash 能执行的根本原因。
3. **approval-gate = monkey-patch 该回调**（Bash 沙箱门控 + 白名单 approve + 布局保护），agent-server 进程内裁决，不经协议传递、对 kimi 透明不可绕过。
4. **归属分层**：ACP 协议 wire 由 agent-server 处理，不暴露消费层——openhands-client 只定义审批决策 + 生成 patch 指令，由 service-manager 注入（wrapper 先 exec patch 再 runpy 起 agent-server，`APPROVAL_GATE_ENABLED=false` 可关）。

> **取证注意（防误判）**：ACP 协议层 JSON-RPC 往返走 stdio 通道，**不落盘 events 目录**——查"kimi 是否发 request_permission"不能用 events 文件 grep（会得到假阴性），要看壳进程日志或直接测壳回调。

## AI-native 开发机制（2026-08-10 落地）

本项目为 AI 开发设计了两层协作机制——**模块指南** + **开发委托**：

**1. 模块 agent.md（进模块先读）**：每个 `src/{模块}/agent.md` 是模块 AI 开发指南（自包含：世界观 Scope 归属 / 接口规范落点 / 开发纪律 ≤15 条 / 文档地图，≤60 行）——开发某模块前先读它，零上下文可上手。程序化强制：`agent-md-rules` check（行数/纪律/引用新鲜度）+ `requireAgentMd`（无 agent.md 的模块 check 直接拦）。

**2. 子模块开发委托（主 agent 架构统筹 → coder subagent 独立实现）**：大模块/批量文档开发时，主 agent 后台开 coder subagent（prompt 先读目标模块 `agent.md` 注入知识），subagent 独立完成实现 + 测试 + 文档，主 agent 只收 SubagentResult 摘要 + 统一验证（verify + 对抗式审查）——**不占据主 agent 架构统筹的上下文**（实测 13 模块并行省 ~10x）。

```mermaid
flowchart LR
    M[主 agent 架构统筹] -->|AgentSwarm 派发| S[coder subagent ×N]
    S -->|先读| A[src/模块/agent.md 自包含指南]
    S -->|独立实现 + 测试 + 文档| R[SubagentResult 摘要]
    M -->|验收不降质量门| V[npm run verify + 对抗式审查]
```

> 详见 `AGENTS.md` 三种 md 文件本体论（README=外部认知 / agent.md=内部自我认知 / SKILL=方法论）+ `.agents/skills/develop-workflow/SKILL.md`「子模块开发委托」节。

## 参考源约定（旧项目）

本项目从旧 mypi 项目迁移知识资产，并移植其 agent 核心接口；旧项目保留原样作**参考源**（历史决策、实现细节、耦合教训对照）。

- 参考源路径以环境变量 `MYPI_REF` 提供（**文档不硬编码路径**，见 AGENTS.md「参考源约定」）
- `project_develop_docs/` 中迁移的历史文档（plans / designs / archive / devlogs / research）内路径指向旧实现——标注「历史参考（参考源 = MYPI_REF）」，不逐条追改
- 复用边界：方法论 / 规范 / 坑记录可复用；代码移植 = 复制实现 + scope 原语解耦改造（2026-08-08 起，用户拍板），不盲目复制外设接口

## 快速开始（新用户）

```bash
npm run setup   # ① 一条命令：装依赖 + 生成全局命令 mytiny
mytiny          # ② 任意目录启动 agent（TUI 交互；agent 数据存 {cwd}/.mypi/agents/）
npm run verify  # 可选：闭环自测（typecheck + test + check + 解耦/存储断言）
```

**前提**：已安装 Node.js（≥ 22，含 npm）。

**`npm run setup` 做了什么**：`npm install`（装 `@earendil-works/pi-tui` / `tsx` 等依赖）+ `npm link`（把 `mytiny` 注册为全局命令）。等价于手动分两步执行。

**Windows cmd 封装**：`npm link` 后生成 `mytiny.cmd`（cmd）/ `mytiny.ps1`（PowerShell）/ `mytiny`（Git Bash）三个全局命令，任意目录直接敲 `mytiny` 启动。卸载：`npm unlink`。

**安装目录**：全局命令装在 npm 全局 prefix 下（`npm prefix -g` 查看，Windows 默认为 `%APPDATA%\npm`）。若 cmd 里敲 `mytiny` 提示"不是内部或外部命令"，把该目录加进系统 PATH 即可。

> 数据存储语义：agent 数据存 `.mypi/agents/`——**当前工作目录**（不向上找项目根）；从哪个目录启动就存哪，无则新建，重进同一目录自动恢复上次 agent（`已自动恢复 agent_xxx`）。

## 验证

- `npm run verify` —— 全量验证（typecheck / test / check / 解耦断言 / 存储位置断言）
- agent 数据存当前目录 `.mypi/agents/`（用户拍板，2026-08-08），跨启动自动恢复同一 agent（resume）
