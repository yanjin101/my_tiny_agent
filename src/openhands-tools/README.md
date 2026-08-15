# openhands-tools

cu_*/e2e_* 工具面（MCP server 形态）——大脑经 cu_* 控制小脑（brain-link）、主 agent 经 e2e_* 观测大脑闭环（e2e-mcp）。移植自参考源 `openhand_service/tools/`（参考源 = MYPI_REF），06 移植：复制实现 + 适配（硬编码路径 env 注入、SKILL.md 模板内联、brainClient 反模式消除、screen 链路裁剪）。**steer 工具面 2026-08-10 移入 openhands-mcp 内部托管**（plan 27——独立 steer-mcp server 8127 停用移除，见 `src/openhands-mcp/README.md`）；**plan 53 Step 16：steer_start 归档**（steer.ts 移 archive/2026-08-15-steer-archived/，主 agent → 大脑外部注入改走 e2e_steer——独立通道防洗脑，语义见术语表「大小脑链接」组）。

## 是什么

openhands-client 的**消费方形态**（与 CLI 命令面互补）：**MCP 工具面**，agent 会话内直接调用。三个工具面：
- **brain-link**（cu_* 工具，手写 MCP server，零 SDK 依赖）：cerebellum 分区 4 个（**cu_act 确定性单动作执行——直接调 screen-tools（Step 15，删文本注入）/ cu_status 当前步骤状态 / cu_get_events 增量 / cu_trace 全量回溯**）——**大脑控制小脑**（http 长驻 :8125，service 托管）；**hook 事件驱动宿主**（plan 53：cu_act 执行结果 → 注入大脑决策请求，替代大脑轮询）
- **brain-save-mcp**（cu_save_* 3 写 + cu_recall 1 读，独立 stdio MCP，plan 40 + plan 60）：cu_save_workflow / cu_save_pitfall / cu_save_audit（**大脑写自己 workspace 文件**——命令内写死路径，wrap-before-exposing）+ **cu_recall（决策前按需召回——读 pitfalls/workflow，keywords 子串筛选，补读写闭环，plan 60）**——**不进 brain-link（职责域分离：brain-link = 控制小脑跨会话，cu_save/cu_recall = 大脑操作自己记忆本地）**
- **e2e-mcp**（e2e_* 6 工具，官方 SDK MCP）：e2e_spawn（**方案 C 纯注入驱动**——普通会话 + 注入初始指令，弃官方 goal 循环（plan 53 Step 8：注入与 goal loop 互斥实证）；computer_use 类 goal 走 computer-use-user-interact 封装层注入）/ e2e_observe（进度快照，无副作用）/ **e2e_events（事件流观测——消费壳事件 API `/api/conversations/{id}/events/search`（与前端观测页 brain-dashboard 同源），决策过程审计，cron 轮询观察主通道，pit82）** / e2e_intervene（stop_goal/abort/finish，仅用户叫停；**stop_goal = 命令链**——goal stop + 注入停止收尾指令 + 状态核对，返回 `StopGoalCascadeResult`）/ **e2e_steer（主 agent → 大脑外部注入，plan 53 Step 16——injectBrainMessage(run=false) 纯入队立即返回 `{queued:true}`，不唤醒不打断；独立于 brain_link hook 消息队列，防洗脑）** / e2e_result（官方结论 + errHits 确定性验收 + 复盘确认）

**定位（2026-08-09 spec 拍板）**：
- **不注册到工具面**（computer-use 未注册拍板延续）——骨架 + 测试可跑，接入按需
- **screen 工具服务链路裁剪**（dispatch/digest/layout/screen-bridge 等 13 文件）——computer-use 链路核心，依赖未移植外设
- **SKILL.md 模板内联**（参考源读 computer-use 外部资产，本项目无）——泛化闭环协议常量
- **brainClient 反模式消除**：模块级 `let brainClient`（参考源自标反模式边缘）→ per-session keyed Map
- 硬编码路径全 env 注入（OH_BASE_URL/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR——no-user-path）

## 模块结构

```
src/openhands-tools/
├── types.ts              ← 模块类型单一事实源（ToolDef/BrainLinkServerOptions/ClientFactory + ENV 环境变量）
├── timeout.ts            ← withTimeout 超时包装（零依赖）
├── http-mcp.ts           ← MCP streamable-http 传输层（brain-link/e2e-mcp 共享；日志目录 env 注入）
├── brain-link.ts      ← cu_* 控制工具（手写 stdio JSON-RPC 2024-11-05；--http --port 8125 入口；大脑控制小脑）
├── brain-inject.ts    ← 共享注入底层（injectBrainMessage——busy 保护查壳实时 + sendMessage run 参数化；brain-link 注入大脑决策请求 / e2e_steer 外部注入共用，plan 53 Step 16）
├── brain-save-mcp.ts  ← cu_save_* 3 工具（独立 stdio MCP，plan 40；大脑写自己 workspace 文件——命令内写死路径，不进 brain-link）
├── e2e-mcp.ts            ← e2e_* 6 工具（官方 SDK；per-session keyed client；--http --port 8126 入口；e2e_events 事件流观测——壳事件 API 与前端同源，pit82）
├── computer-use-user-interact.ts ← computer_use 类 goal 用户交互封装层（goal 注入模板 + 搭屏 workflow + 归一化解析，plan 37；e2e_spawn 注入分流引用）
├── brain-link.test.ts ← 虚拟 stdio PairIO 测试（工具面全暴露/hook 检测/事件加工/cu_act/cu_trace/无 cu_review/未知拒绝，19 用例）
├── brain-inject.test.ts ← injectBrainMessage 测试（IDLE 唤醒/busy→IDLE 延迟注入/持续 busy 放弃/run=false 纯入队/抛错上抛，6 用例，plan 53 Step 16）
├── brain-save-mcp.test.ts ← cu_save_* 3 命令测试（写死路径/追加覆盖/未知拒绝，plan 40）
└── e2e-mcp.test.ts       ← mock client 注入测试（goalStart/errHits 三分支 + e2e_steer 入队，32 用例）
```

> **steer 已移出并归档（plan 27 内部托管 → plan 53 Step 16 归档）**：旧 steer_start（`src/openhands-mcp/commands/steer.ts`，prompt 注入打断式纠偏）已随 plan 53 Step 16 归档至 `project_develop_docs/archive/2026-08-15-steer-archived/`（openhands-mcp registry 移除 steer_start，命令表 18）。**主 agent → 大脑外部注入改走 `e2e_steer`**（e2e-mcp 工具面，injectBrainMessage run=false 纯入队——不打断不唤醒，独立于 brain_link hook 队列防洗脑）。

## 工具描述（cu_* 4 个——brain-link，大脑↔小脑协作通道）

> brain-link = **大脑（被管会话）↔ 小脑（另一个被管会话）的协作通道**：大脑经 cu_* 驱动小脑执行 workflow、观测小脑进展。工具按 target 路由（cerebellum = 小脑控制分区）。cu_* 无 LLM call——全部是对 OpenHandsClient 的确定性薄封装（读文件 + 调壳 API），LLM 执行在壳内被管会话。

### cerebellum 分区（小脑确定性执行 + 大脑只读观察，7 个——plan 53 Step 15：cu_act 直接调 screen-tools；plan 55 v2：+cu_schema 渐进式详情层；plan 56：+cu_observe/cu_input_method 大脑眼睛）

| 工具 | 用途 | 关键参数 |
|------|------|---------|
| `cu_act` | **确定性单动作执行**（plan 53 Step 15）：brain-link **直接调 screen-tools（8123）** 执行原子动作（程序调用，不经小脑 LLM 文本注入——工具必然执行，无"未执行即停"）；**结构化 {tool, args}**（Step 9：大脑指定工具+参数）；执行结果（成功/失败/超时）直接注入大脑决策请求（hook 信号源 = 直接调用结果，非 WS 事件检测）；**tool 参数描述 = 渐进式索引层（plan 55 v2）**——14 个 screen_* 工具名 + 首句语义（≈500 字符），详细参数/坐标/坑提示经 `cu_schema {tool}` 按需查询（类似 CLI subcommand --help） | `tool`（索引描述）/ `args?` |
| `cu_schema` | **查询 screen_* 工具完整 schema（plan 55 v2 渐进式详情层）**：返回指定工具完整描述（参数名/必填/坐标基准/坑提示）——大脑决定用哪个工具后查详情，避免猜参数；拉取失败降级 {ok:false, available:[13 工具名]}（工具存在性可知） | `tool`（必填，∈ 白名单） |
| `cu_observe` | **只读观察通道（plan 56，大脑眼睛）**：直接调 screen-tools **感知类**工具（perceive/region/title/list/size/input_method），**同步返回**（不经 cu_act→hook 注入异步链路）——决策前看屏幕/窗口/输入法状态，边看边做；**操作类经此通道不可达**（白名单拒绝 ERR_OPENHANDS_TOOLS_OBSERVE——大脑只决策不下手） | `tool`（必填，∈ OBSERVE_TOOL_NAMES）/ `args?` |
| `cu_input_method` | **输入法检测（plan 56）**：查前台窗口输入法状态 `{input_method: en/zh, hwnd, window_title}`——毫秒级零 OCR（Win32 确定性），输入前查状态根治盲切输入法 | — |
| `cu_status` | 上次执行结果 + step + stalled（当前步骤状态，无 8 态机——小脑无会话 run） | — |
| `cu_get_events` | 小脑事件增量（after 游标——保留，历史事件回溯） | `after?` |
| `cu_trace` | **全量回溯**：小脑会话全量事件历史（壳 events/search 封装，next_page_id 分页翻页；依赖镜像 session_id，无会话报错） | `after?` / `limit?` / `type?` |

### brain-save-mcp（复盘沉淀写点 + 决策召回，4 个——大脑记忆操作命令化，plan 40 + plan 60，独立 stdio MCP）

> **设计原则（wrap-before-exposing，参考 kimi-code edge-exposure.md）**：大脑文件写能力**不暴露裸 path 参数**——wrap 成**有限命令集，命令内写死目标路径**。大脑无 Bash（approval-gate 全拒）+ 无 path 参数（`goalKey` 只是路由 key 非路径）→ 大脑只能写三个固定文件（复盘三写点），零逃逸面。
>
> **形态 = 独立 stdio MCP（2026-08-13 用户指正）**：**不进 brain-link**——brain-link 是"大脑控制小脑"的工具面（http 长驻，跨会话操作）；cu_save_* 是"大脑写自己 workspace 文件"（本地操作）——职责域不同，分开。cu_save_* 做独立 stdio MCP server（壳为大脑会话 spawn，进程随会话生灭，本地直写文件零网络）。接线：`OH_BRAIN_MCP_CONFIG` 的 mcpServers 加 stdio 条目（`command` 字段 → openhands-sdk `_mcp_config_to_acp_servers` 映射 `McpServerStdio`，kimi acp 会话自行 spawn）。

| 工具 | 用途 | 写死目标路径 | 写语义 | 关键参数 |
|------|------|-------------|--------|---------|
| `cu_save_workflow` | 保存 workflow 修订（版本迭代 vN→vN+1） | `.mypi/goal_memory/{goalKey}/workflow-{v}.md`（v 自动递增） | 覆盖 | `content` / `goalKey`（如 e2e-msrikg33） |
| `cu_save_pitfall` | 保存坑记录（累积追加） | `.mypi/goal_memory/{goalKey}/pitfalls.md` | 追加 | `content` / `goalKey` |
| `cu_save_audit` | 保存复盘审计（postmortem） | `.mypi/goal_memory/audits/postmortem-{日期}-{goalKey}.md` | 覆盖 | `content` / `goalKey` |
| `cu_recall`（plan 60） | **决策前按需召回**——读自己的 pitfalls/workflow，keywords 子串筛选（简单 includes 不引 RAG） | `{goalKey}/pitfalls.md` + `workflow-{v}.md` | 读（只读） | `goalKey?` / `keywords?`（不指定 goalKey 跨 goal 读 pitfalls） |

> **cu_review 已封装为 review skill（plan 40 收尾完成）**：旧 cu_review（path + goal_memory 白名单）**已从 brain-link 工具面移除**——复盘能力提升为**方法论 skill**（`.agents/skills/review/SKILL.md`：复盘流程 → 读上下文 → 写 workflow 修订 + 坑记录 + 审计，三写点路径规范），大脑/主 agent/子 agent 复盘时加载。分层：**skill 是知识（LLM 决定用不用），cu_save_* 是执行（固定命令）**——skill 教"复盘要写什么"，cu_save_* 执行"写到哪里"。**移除后大脑文件写唯一通道 = cu_save_* 三命令**（无通用 path 写入口，"大脑只能写三个固定文件"论断成立）。

## 工具描述（e2e_* 6 个——e2e-mcp，主 agent 观测闭环）

> e2e-mcp = **主 agent 观测大脑闭环的工具面**：建大脑会话给 goal → 观测进度 → 用户叫停介入 → 收结论。主 agent 只挂本 MCP（看不到 cu_*/screen_*，约束工具面），裁判职责在官方 goal 循环 + errHits 确定性程序。

| 工具 | 用途 | 关键参数 |
|------|------|---------|
| `e2e_spawn` | 建大脑会话给 goal（**方案 C 纯注入驱动**——普通会话 + 注入闭环指令，弃官方 goal 循环（plan 53 Step 8）；**computer_use 类 goal 走 computer-use-user-interact 封装层注入**：搭屏前置 + computer_use 执行纪律 + 闭环协议引用；非 computer_use 回退通用模板；**mode 双模式（plan 63 坑 100 根治）**：reuse（默认）复用既有会话省 prefix cache / new 强制新建干净上下文） | `goal` / `acceptance`（验收标准，如"errHits 非空"）/ `workDir?` / `mode?`（reuse/new，默认 reuse） |
| `e2e_observe` | 大脑闭环进度快照（只观测，无副作用——不判停滞不介入） | `goalId?`（默认最近大脑会话） |
| `e2e_events` | 大脑闭环事件流（决策过程审计——消费壳事件 API `/api/conversations/{id}/events/search`，与前端观测页同源；cron 轮询观察主通道 pit82，不原生读文件/curl） | `goalId?` / `after?` / `limit?`（默认 50） |
| `e2e_intervene` | 仅用户叫停时终止大脑闭环；**stop_goal = 命令链**（① 官方 goal stop → ② 注入「停止收尾」指令（Step 15 后收尾 = 复盘 cu_save_* + finish，无停小脑——小脑无会话 run）→ ③ 状态核对大脑 paused/finished 才返回 ok）——返回 `StopGoalCascadeResult{action, brain, cerebellum, ok}`；abort = 弃会话 / finish = 收尾 | `action`（stop_goal/abort/finish）/ `reason?` |
| `e2e_steer` | **主 agent → 大脑外部注入（plan 53 Step 16）**：injectBrainMessage(run=false) 纯入队——立即返回 `{ queued: true }`，不唤醒不打断（大脑 busy 也不打断，pit90）；消息进大脑上下文队列，大脑下一轮消费生效。**与 brain_link hook 消息队列隔离**（brain_link = 大脑↔小脑控制链接；e2e_steer = 主 agent 外部输入，防洗脑——语义见术语表「大小脑链接」组） | `content`（必填）/ `goalId?` |
| `e2e_result` | 收结论（官方 final_response + errHits 确定性验收 + 复盘确认） | `goalId?` |

## 核心 API

- `startBrainLinkServer({input?, output?, toolTimeoutMs?})` —— 手写 stdio MCP server（虚拟流注入测试；cu_* 4 工具，无 cu_review——复盘走 review skill + cu_save_*）
- `setClientFactory(factory)` + `handleCall(name, args)` —— e2e-mcp 工具分发（factory 注入测试 mock；注入时清 per-session Map）
- `startHttpMcpServer({port, name, tools, callTool})` —— streamable-http 长驻 server（每请求新建 McpServer，防连接复用）
- `withTimeout(p, ms, label)` —— 超时包装（TimeoutError）
- 环境变量：`OH_BASE_URL` / `OH_PROJECT_ROOT` / `OH_WORKDIR`（brain-link 工作目录，默认项目根）/ `OH_STATE_DIR`（默认 `{root}/.mypi/openhands`）/ `GOAL_MEMORY_ROOT`（默认 `{root}/.mypi/goal_memory`）/ `AUDITS_DIR` / `OH_CEREBELLUM_MCP_CONFIG`（service 托管注入 plan 34：小脑会话挂 screen-tools screen_* 白名单禁 bash）/ `OH_BRAIN_MCP_CONFIG`（service 托管注入 plan 34：大脑会话挂 brain-link cu_* 工具面）/ `OH_THREE_SCREEN_NORM`（三分屏归一化坐标覆盖，格式 "0.25,0.25,0.5"——0-1 归一化宽度占比，搭屏 workflow 用，plan 37）/ `OPENHANDS_TOOLS_LOG_DIR`

## 领域设计（placement tree——design.md §7 格式）

> 归属：openhands-tools = openhands-client 的**工具面消费方**（MCP server 形态）。Scope 归属见下节；本树回答"谁用我、我暴露什么、我依赖谁"（serves/exposes/depends）。

```text
domain: `openhands-tools`（工具面——brain-link + brain-save + e2e-mcp，owning scope: App 进程）
├─ serves（谁用我——how they reach me）
│   ├─ (MCP stdio) 大脑（被管 kimi acp 会话）— cu_save_* 工具面（brain-save：写自己 workspace 复盘三写点）
│   ├─ (MCP http)  大脑（被管 kimi acp 会话）— cu_* 工具面（brain-link：控制小脑）
│   ├─ (MCP http)  主 agent（kimi code）       — e2e_* 工具面（e2e-mcp：观测大脑闭环）
│   └─ (WS/REST) 前端观测页 brain-dashboard — 消费壳事件 API（e2e_events 同源，非本模块直连）
├─ exposes（接口/端点，按 scope）
│   ├─ App（进程）: brain-save MCP（stdio）  — cu_save_* 3 工具（写自己文件，随大脑会话生灭）
│   ├─ App（进程）: brain-link MCP（:8125）  — cu_* 控制工具（service 托管长驻）
│   ├─ App（进程）: e2e-mcp MCP（:8126）    — e2e_* 6 工具（观测闭环 + 外部注入）
│   └─ 端点白名单 = 工具面注册表（见下节——只注册映射工具，未知 → isError）
└─ depends（我依赖谁——calling style）
    ├─ openhands-client  @App   direct  — 门面（OpenHandsClient 工厂 + 壳 API 封装）
    ├─ openhands-sdk     @App   direct  — 壳（agent-server，外部引用，经门面消费不直连）
    ├─ goal_memory 目录  @Workspace direct — cu_save_* 写死路径目标（.mypi/goal_memory/）
    └─ @modelcontextprotocol/sdk + zod — MCP 协议 + schema
```

**模块间接线（谁连谁，集成测试前必读）**：

```text
大脑（kimi acp 会话）
  ├─ cu_* 控制 → brain-link（:8125）→ openhands-client → 壳 agent-server（:8000）→ 小脑会话
  │     └─ hook 事件驱动（plan 53）：brain-link 检测小脑完成（screen_* completed）→ interrupt 打断（单步）→
  │        读 brain-session.json（e2e-mcp spawn 写）拿大脑会话 id → sessionPrompt 注入决策请求（run=true 唤醒大脑）
  ├─ cu_save_* 写 → brain-save（stdio，随会话 spawn）→ .mypi/goal_memory/{goalKey}/（命令内固定路径）
  └─ 无 Bash（approval-gate 全拒——大脑不能直接脚本操作文件，只能经 cu_save_* 写复盘三写点）

主 agent（kimi code）
  └─ e2e_* 观测 → e2e-mcp（:8126）→ openhands-client → 壳事件 API（/api/conversations/{id}/events/search）

小脑（被管会话）
  └─ screen_* 操作 → screen-tools（:8123）——不经过本模块（独立工具面）
```

## 端点白名单（edge-exposure.md §1/§6 映射——actionMap 白名单）

> 工具面 = 白名单：**只有注册的工具可调**（未知工具 → isError）。脑/小脑工具面约束 = 挂载层（e2e-mcp env 注入 OH_BRAIN_MCP_CONFIG / OH_CEREBELLUM_MCP_CONFIG），大脑只见 cu_* + cu_save_*、小脑只见 screen_*。

| 工具面 | 白名单（映射工具） | 形态 | 大脑/小脑可见性 |
|--------|-------------------|------|----------------|
| brain-save（大脑工具面） | cu_save_workflow/cu_save_pitfall/cu_save_audit | stdio（随会话 spawn，plan 40） | 大脑会话挂载（OH_BRAIN_MCP_CONFIG 加 stdio 条目） |
| brain-link（大脑工具面） | cu_act/cu_status/cu_get_events/cu_trace（plan 53 Step 15：删 cu_abort/cu_resume/cu_pause/cu_interrupt/cu_confirm/cu_finish/cu_cleanup——小脑确定性执行无会话 run，生命周期控制失去对象） | http :8125（service 托管） | 大脑会话挂载（OH_BRAIN_MCP_CONFIG） |
| e2e-mcp（主 agent 工具面） | e2e_spawn/e2e_observe/e2e_events/e2e_intervene/e2e_steer/e2e_result | http :8126（service 托管） | 主 agent 挂载（.kimi-code/mcp.json） |
| screen-tools（小脑工具面） | screen_* 14 个 | http :8123（service 托管） | 小脑会话挂载（OH_CEREBELLUM_MCP_CONFIG，禁 bash） |

## Scope 归属（06 移植）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例 | **App 级无状态句柄**（per-target/per-session） | brain-link 按 target（cerebellum）缓存；e2e-mcp 按 session_id keyed Map（插入顺序 = 最近） |
| brainClients Map（e2e-mcp） | **Session 级**（keyed by session_id） | 消除模块级 `let brainClient` 反模式；setClientFactory 注入时清空（测试隔离） |
| HTTP/stdio server | **App**（进程） | http 长驻（--http --port）；stdio 由壳 spawn |

## 依赖方向

只 import `src/openhands-client/index.ts`（门面）+ `@modelcontextprotocol/sdk` + `zod`（已装）；门面不反向 import（ESM 环消除）。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-tools.md`
- 设计：`project_develop_docs/designs/openhands-tools.md`
- 实施：`project_develop_docs/plans/06-openhands-tools.md`
- 参考源（参考源 = MYPI_REF）：`openhand_service/tools/ 工具面模块` / `e2e-mcp.ts` / `http-mcp.ts` / `timeout.ts` + 测试

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandstools-reviewer`（06 spec 决策表 + 已知坑）
- 文档/流程 → `openhandstools-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- （06 移植后记录——对抗式审查 new 实例，读 reviewer 文件注入知识，不 resume）
