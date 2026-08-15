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
- 大脑闭环（plan 53 事件驱动，2026-08-14）：下发（cu_act 单动作）→ **hook 注入唤醒**（brain-link 检测小脑 screen_* 完成信号 → 自动注入大脑"小脑第 N 步完成+摘要"，替代 cu_get_events 长轮询）→ 决策下一步 → 复盘（cu_save_* 三写点沉淀 goal_memory，review skill 方法论）→ 迭代 workflow（版本化）；小脑 = 纯执行器（单动作输入输出，无结论），结论判断全归大脑

> **设计思想（为什么这样分层）**：屏幕操作是高频"感知→判断→动作"循环，若大脑直接做会被操作细节淹没上下文——小脑持有执行上下文（长时间低功耗跑），大脑只在升级/卡住时介入（控制面）。**小脑工具面白名单是硬约束**：只能屏幕操作、不能跑脚本——防止"作弊路径"（绕过真实桌面操作直接用脚本求结果）。端到端验证必须走小脑屏幕操作路径。

## 大脑/小脑工具接口（plan 53 事件驱动架构，2026-08-14）

**三主体挂载全景**（被管会话的 MCP 工具面由 service-manager 注入 env 配置——`OH_BRAIN_MCP_CONFIG`（e2e-mcp 进程）挂大脑、`OH_CEREBELLUM_MCP_CONFIG`（brain-link 进程）挂小脑）：

```mermaid
flowchart LR
    M[主 agent<br/>e2e-mcp 8126] -->|e2e_spawn 建会话<br/>e2e_observe/events/result 观测| B
    B[大脑<br/>kimi acp 会话] -->|cu_act 单动作下发| C[小脑<br/>kimi acp 会话]
    B -->|cu_save_* 复盘三写点| G[(goal_memory)]
    C -->|screen_* 执行完成| H[brain-link hook<br/>8125 进程内]
    H -->|注入完成信号唤醒大脑| B
```

**大脑工具面**（brain-link http 8125，4 工具；cu_save stdio，3 工具——plan 53 Step 15 后小脑确定性执行，7 个生命周期工具已删）：

| 类别 | 工具 | 职责 |
|------|------|------|
| 执行（唯一下发通道） | `cu_act {tool, args}` | 单动作下发：大脑指定 screen_* 工具+参数，**brain-link 直接调 screen-tools（8123）执行**（Step 15 确定性执行，不经小脑 LLM）；结果（成功/失败/超时）直接注入大脑决策请求 |
| 观测 | `cu_status` | 上次执行结果 + step + stalled（当前步骤状态，无 8 态机） |
| | `cu_get_events {after}` | 增量事件长轮询（≤10s；thought 归并 + 工具输出摘要化） |
| | `cu_trace {after,limit,type}` | 全量事件历史回溯（壳事件搜索分页翻页合并） |
| 复盘写 goal_memory | `cu_save_workflow {content, goalKey}` | 写 `goal_memory/{goalKey}/workflow-{v}.md`（版本递增） |
| | `cu_save_pitfall {content, goalKey}` | 写 `goal_memory/{goalKey}/pitfalls.md`（追加） |
| | `cu_save_audit {content, goalKey}` | 写 `goal_memory/audits/postmortem-{date}-{goalKey}.md` |

**小脑工具面**（screen-tools http 8123，13 个暴露；白名单禁 bash/read——小脑只能屏幕操作，无作弊路径；`screen_window_move` 为引擎内部原语不暴露）：

| 类别 | 工具 |
|------|------|
| 感知（确定性零 OCR） | `screen_windows_list`、`screen_window_title`、`screen_screen_size` |
| 感知（OCR，含 content_changed/no_progress/blank_region 信号） | `screen_perceive`（可 target_hwnd 窗口级）、`screen_perceive_region`（区域聚焦） |
| 操作 | `screen_act`（激活+校验）、`screen_click`、`screen_type`（人类化间隔）、`screen_hotkey`、`screen_scroll_page`（防跳帧） |
| 布局 | `screen_layout_windows`（三列归一化）、`screen_clear_obstacles`、`screen_back`（归还前台） |

**主 agent 观测面**（e2e-mcp http 8126，6 工具；只观测不介入——观测者纪律）：

| 工具 | 用途 |
|------|------|
| `e2e_spawn {goal, acceptance}` | 建大脑会话 + 注入闭环指令（普通会话纯注入驱动，方案 C） |
| `e2e_observe` | 进度快照（不判停滞不介入） |
| `e2e_events {goalId, after, limit}` | 事件流审计（与观测页 brain-dashboard 同源） |
| `e2e_result` | 最终结论 + errHits 确定性验收 + 复盘落盘确认 |
| `e2e_intervene {action}` | 仅用户叫停：stop_goal / abort / finish |
| `e2e_steer {content}` | 主 agent → 大脑外部注入（run=false 纯入队不打断，独立于 brain_link hook 队列防洗脑，plan 53 Step 16） |

**通信通道（物理层）**——大脑与小脑从不直接通信：大脑经 brain-link MCP 调 `cu_act`，**brain-link 直接调 screen-tools（8123）确定性执行**（Step 15——不经小脑 LLM 文本注入，工具必然执行）；执行结果（成功/失败/超时）作为 hook 完成信号**直接注入大脑决策请求**（sendMessage run=true 唤醒）：

```mermaid
sequenceDiagram
    participant B as 大脑会话<br/>kimi acp
    participant L as brain-link MCP<br/>8125
    participant T as screen-tools<br/>8123
    participant O as 壳 agent-server<br/>会话注入

    B->>L: callTool cu_act {tool, args}
    L->>L: 白名单校验 + schema 必填校验
    L->>T: 直接调 screen-tools（程序调用）
    T-->>L: 执行结果（成功/失败/超时）
    L->>O: sendMessage run=true<br/>注入「小脑第N步完成+摘要」
    O->>B: 唤醒大脑：判断输出 → 决策下一步
```

```mermaid
sequenceDiagram
    participant L as brain-link<br/>cu_act 处理器
    participant H as hook 检测<br/>maybeInjectBrain
    participant I as injectBrainMessage<br/>brain-inject.ts
    participant B as 大脑会话

    L->>L: 执行完成 → 构造完成信号
    L->>H: 节流合并 + 无进展熔断检查
    H->>I: 查大脑实时状态（busy 保护 pit90）<br/>→ sendMessage run=true
    I->>B: 注入决策请求（run=true 唤醒）
    B->>B: 判断小脑输出 → 决策下一步
```

**一次"一步一停"闭环时序**（大脑决策 → brain-link 直调 screen-tools → 结果注入唤醒）：

```mermaid
sequenceDiagram
    participant B as 大脑 LLM<br/>kimi acp
    participant A as cu_act 处理器<br/>brain-link.ts
    participant T as screen-tools<br/>8123
    participant I as injectBrain<br/>brain-inject.ts
    participant S as 壳会话注入<br/>sendMessage run=true

    B->>A: cu_act {tool, args}（决策：工具+参数）
    A->>T: 直接调 screen-tools（确定性执行）
    T-->>A: 结果（成功/失败/超时）
    A->>I: 完成信号 → 注入决策请求（节流+熔断+busy 保护）
    I->>S: 注入"小脑第N步完成"（run=true 唤醒）
    S->>B: 唤醒大脑：判断小脑输出 → 决策下一步
    B-->>A: 下一个 cu_act（循环至验收达成/确证无法达成）
```

**注入唤醒纪律**（pit90 教训——大脑 busy 时注入会触发壳 supersede→interrupt→kimi 空完成，会话报废）：**每个 cu_act 下发后大脑必须立即结束本轮 run()**（下发即以一行「已下发第 N 步：{tool}」作最终回复的纪律），等 hook 注入唤醒后再决策；hook 注入前查大脑实时状态（busy → 延迟重试 ≤10s 后放弃，不打断）。

## 工具设计原理（大脑工具面——dsh 极简模式映射，2026-08-15）

**动机**：大脑（deepseek-v4-flash）执行 e2e 任务每步 LLM 推理 30-100s + 工具面嵌套 JSON 增加模型解析负担。洞察：dsv4-f 对 dsh（deepseek-harness）harness 工具 RL 训练过拟合——模型最熟悉「bash + str_replace_editor 双工具极简面」。**工具设计向模型训练面收敛**：少工具、命令直传、纯文本输出、行为化描述、防盲改自约束、前缀稳定。调研见 `project_develop_docs/research/2026-08-15-1320-dsh-minimal-dual-tool.md`，决策见 `project_develop_docs/specs/modules/brain-tool-minimal.md`，终态见 `project_develop_docs/designs/brain-tool-minimal.md`。

**五个设计原理**：

| 原理 | 含义 | 大脑工具面落地 |
|------|------|---------------|
| 工具面 = 训练面（少而精） | 模型最熟的工具形状 = RL 训练见过的形状，不发明新格式 | 11 工具收敛 4（cu_act 动作 / cu_observe 观察 / cu_memory 记忆 / cu_status 状态） |
| 输入输出 = 训练形状 | SWE-bench 扁平 JSON + bash 纯文本输出 | 输入 `{command, ...扁平参数}`（无嵌套 args）；输出纯文本 body + 行尾 `[error: ...]`（数据非 isError） |
| **工具描述自包含** | screen_* 是自定义工具**非模型训练面**——描述必须让模型读一遍就会正确调用，不靠猜/不靠失败反馈试错/不需要独立 schema 查询工具 | 每个 command 一行参数说明（15 command ≈ 20 行描述，体积可控） |
| 防盲改靠工具自约束 | 不挂"先观察再操作"策略门，靠工具契约强制 | cu_act 操作目标须来自 cu_observe 结果（契约）；输入文本前确认输入法英文（描述原语） |
| prompt 一致性 | 描述定稿逐字固定（KV cache 前缀稳定），换模型/换环境不重写 | 描述全文定稿于 design，实施逐字用 |

**4 工具分工**（互补性由契约保证，不由模型自觉）：

```mermaid
graph TD
    B[大脑] -->|cu_act 动作| A[小脑执行<br/>click/type/hotkey/act/...]
    B -->|cu_observe 观察| O[只读感知<br/>list/perceive/region/icons/input_method/...]
    B -->|cu_status 状态| S[任务状态<br/>phase/ready/last_action/stalled + trace]
    B -->|cu_memory 记忆| M[goal_memory<br/>recall/save_workflow/save_pitfall/save_audit]
```

**关键推论**：
- **扁平 JSON vs 嵌套 JSON**："模型对扁平更熟"是**推断**（research 已标注，无直接证据）——实施后可 A/B 实测验证（同任务扁平 vs 嵌套比推理耗时/成功率）
- **程序面双层分离**：引擎（screen_*）与程序面（e2e/CLI/观测页）保留 JSON；**只工具返回面纯文本化**——最小改动面
- **状态/phase 由确定性工程维护**（非大脑自报——"大脑老是认为可观测面搭好了"坑）：cu_status 调用时惰性验证三分屏（win API 毫秒级）→ phase 环境准备→执行自动推进
- **command 分发器（映射层）**：cu_act/cu_observe 的 command = 简短动作名（click/type/...非 screen_* 全名），brain-link 内部映射层重组参数调 screen-tools——引擎零改动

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
- **控制面决策依据**：命令合法性由状态机决定（消费层 openhands-mcp CLI 命令面 run/abort/finish 等按状态机转换表校验——非法操作被拦截）——控制面命令 = "状态机允许的转换"

**意义**：大脑/小脑会话（壳内被管会话）的连续工作被状态机抽象为可观测、可恢复、可控制的状态分类——主 agent/大脑控制小脑的动作全部映射为状态转换（run/abort/finish），杜绝"对任意状态做任意操作"的混乱。**注意（plan 53 Step 15）**：小脑改确定性执行（brain-link 直调 screen-tools，不经小脑 LLM run）后，大脑的 cu_* 工具面只剩 cu_act/cu_status/cu_get_events/cu_trace（7 个生命周期控制工具已删）——状态机是壳层/消费层 CLID 的底座，不再经 cu_* 暴露给小脑控制。

## 壳侧审批门控（approval-gate，2026-08-12 接线结论）

**定位**：约束大脑/小脑（kimi ACP 子进程）的 built-in 工具（bash/read）。**Bash 无条件 reject**（大脑文件读写用 cu_save_* 工具面，plan 40；plan 38 沙箱门控已废弃——审批时点拿不到命令内容不可行）+ 布局保护 + 白名单秒批。模块 `src/openhands-client/approval-gate.ts`（曾用名 `acp-hook`，已改名）。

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
3. **approval-gate = monkey-patch 该回调**（Bash 无条件 reject + 白名单 approve + 布局保护），agent-server 进程内裁决，不经协议传递、对 kimi 透明不可绕过。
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
