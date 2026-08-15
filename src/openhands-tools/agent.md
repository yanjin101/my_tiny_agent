# agent.md: openhands-tools（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: openhands-client 第三个消费方（MCP 工具面形态）——大脑经 cu_* 控制小脑（brain-link，手写 stdio）+ 主 agent 经 e2e_* 观测闭环（e2e-mcp，官方 SDK）。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/openhands-tools.md`（决策表/Scope 原语——本文件引用不复制）
> 关联 README: `src/openhands-tools/README.md`（外部认知——工具描述/API）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| brain-link targets Map（brain-link.ts） | App（进程，per-target） | keyed by "cerebellum"；每 target 独立 client/transport + lastAction/hook 状态（去 step 后无事件缓冲——plan 66 纯文本返回不经长轮询） |
| e2e-mcp brainClients Map（e2e-mcp.ts） | Session（keyed by session_id） | per-session keyed client（消除参考源模块级 let brainClient 反模式）；spawn 写、abort/finish 清、observe/intervene/result 复用最近 |
| HTTP/stdio server（http-mcp.ts） | App（进程） | http 长驻（--http --port 8125/8126，service 管理）；每请求新建 McpServer（connect 只能连一次） |

> 明细见 spec §约束 + §核心决策（brainClient 反模式）；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 **cu_\* 工具** → `brain-link.ts` TOOLS 数组 + `call()`/`callCerebellum()` case 分发（**plan 66：3 工具固定——cu_act/cu_observe/cu_status**；输入 `{command, ...扁平参数}`（SWE-bench 风格扁平 JSON），输出纯文本 body + 行尾 `[error: ...]`；旧 cu_get_events/cu_trace 并入 cu_status 的 trace command、cu_input_method 并入 cu_observe 的 input_method command、cu_schema 移除（描述自包含——15 command 参数全在描述内，坑预防分流）；**command 分发器**：cu_act/cu_observe 的 command = 简短动作名（click/type/hotkey/...非 screen_* 全名），ACT_COMMAND_MAP/OBSERVE_COMMAND_MAP 把扁平参数重组为 screen-tools 引擎 tool + args（引擎零改动）；**cu_status.status = 任务状态**（phase=环境准备|执行|复盘 + ready + last_action + stalled，**无 step**——小脑无状态；phase 由确定性工程惰性验证维护：phase=环境准备 时 screen_windows_list 三分屏检查 → 就位写 phase=执行，brain-session.json 读写）；cu_act 直接调 screen-tools 无会话 run——生命周期控制失去对象；手写 http JSON-RPC 2024-11-05——**注意：cu_memory 记忆读写例外，不进 brain-link**（职责域分离，见下）
- 新增 **cu_act 执行通道** → 直接调 screen-tools（8123）http JSON-RPC tools/call（Step 15：brain-link 内零依赖 client，不经小脑 LLM 文本注入——工具必然执行，hook 信号源 = 直接调用结果）
- 新增 **cu_memory 记忆读写工具** → `brain-save-mcp.ts`（独立 stdio MCP，plan 40 + plan 60 合并，plan 66：**cu_memory 单工具 4 command**——save_workflow/save_pitfall/save_audit（命令内写死目标路径，大脑不传 path 零逃逸）+ recall（读自己记忆：pitfalls/workflow，keywords 子串筛选，决策前按需召回，补读写闭环）；官方 SDK McpServer + StdioServerTransport；随大脑会话 spawn，不进 brain-link——brain-link = 控制小脑跨会话，cu_memory = 大脑操作自己记忆本地）
- 新增 **e2e_\* 工具** → `e2e-mcp.ts` TOOLS 数组 + `handleCall()` switch 分发（官方 SDK McpServer；goals 端点薄封装）；**stop_goal = 命令链**（goal stop + 注入「停止收尾」指令 → 大脑自主停小脑 + 收尾 → 状态核对大脑+小脑全 paused/finished 才返回 ok，`StopGoalCascadeResult{action, brain, cerebellum, ok}`）；**e2e_steer = 主 agent 外部注入通道**（injectBrainMessage run=false 纯入队，独立于 brain_link hook 队列——防洗脑，plan 53 Step 16）
- 新增 **主 agent → 大脑注入** → `brain-inject.ts` 共享底层（`injectBrainMessage(client, brainSessionId, content, {run?})`——run=true 唤醒/带 busy 保护查壳实时（pit90，超时放弃不打断）、run=false 纯入队；brain-link 注入决策请求 + e2e_steer 共用，plan 53 Step 16）
- 新增 **computer_use 类 goal 注入** → `computer-use-user-interact.ts`（COMPUTER_USE_USER_INTERACT_TEMPLATE 注入模板 + buildComputerUseGoalInstruction 占位符替换 + buildThreeScreenWorkflow 搭屏 workflow + resolveThreeScreenNorm 归一化解析；e2e_spawn 按 goal 含 computer_use 正则分流注入，非 computer_use 回退通用模板）
- 新增 **传输/共享层** → `http-mcp.ts` startHttpMcpServer（streamable-http；jsonSchemaToZodShape 参数透传）
- 新增 **类型/环境变量** → `types.ts`（ToolDef/BrainLinkServerOptions/ClientFactory + ENV）
- 新增 **判定/介入逻辑** → 不上移本模块（e2e_observe 无副作用、e2e_intervene 仅用户叫停；裁判 = 官方 goal 循环 + errHits 确定性程序）

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. e2e-mcp 客户端状态必须 per-session keyed Map（keyed by session_id）——禁止模块级 `let brainClient` 反模式；setClientFactory 注入时清 Map（测试隔离）
2. cu_act 是唯一下发通道（Step 12 删 cu_run）——小脑 = 单步执行器：大脑拆原子 screen_* 步骤逐个 cu_act 下发（每步一个原子工具调用 + 参数，判断/选参归大脑，小脑零判断）；不注入 workflow 全文、不下发抽象描述（"确认/判断/结合"）
3. 复盘沉淀（review skill，`.agents/skills/review/SKILL.md`）——cu_review 已移除（plan 40 收尾）：大脑文件写唯一通道 = cu_memory save_* 命令（命令内写死路径，不暴露 path 参数）
4. 本模块无 resetTaskState 调用（03 删角色级固定会话；run 内部处理，勿补）
5. 路径全 env 注入（OH_BASE_URL/OH_PROJECT_ROOT/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR）——不硬编码盘符
6. 闭环指令模板内联 GOAL_INSTRUCTION_TEMPLATE 常量（不读外部资产；测试断言"闭环流程"）
7. 小脑会话 max_iterations=1（Step 11 壳层一步一停——每次 run 只 1 轮，创建时固定）
8. 错误码 `ERR_OPENHANDS_TOOLS_*` 前缀（UNKNOWN_TOOL / SAVE_GOALKEY / SAVE_CONTENT / SAVE_UNKNOWN_TOOL——cu_memory 命令；CU_ACT / CU_OBSERVE / CU_STATUS / CU_TRACE——cu_act/cu_observe/cu_status 参数/command 非法）
9. tools/call 抛错 → isError + 消息返回（不崩溃，协议边界）
10. http-mcp 每请求新建 McpServer 实例（connect 只能连一次）；http 长驻 brain-link 必须单例（per-target ctx 共享 lastAction/hook 状态——纯文本返回不经长轮询，plan 66）
11. 只 import `src/openhands-client/index.ts` 门面（门面不反向 import——ESM 环消除）
12. screen 链路零 import（dispatch/digest/layout/screen-bridge/throttle——13 文件裁剪）
13. 测试串行模式（`{name, fn}` 注册 + 末尾 for await——立即入队 + Promise.all 会交错竞态）
14. 零新依赖（@modelcontextprotocol/sdk + zod 已装；package.json 不新增）

## 文档地图

- spec: `project_develop_docs/specs/modules/openhands-tools.md`（决策表/Scope 原语/测试接缝）
- design: `project_develop_docs/designs/openhands-tools.md`（终态）
- plan: `project_develop_docs/plans/06-openhands-tools.md`（06 移植 ticket）
- README: `src/openhands-tools/README.md`（外部认知——工具描述/API）
- computer-use 封装: `src/openhands-tools/computer-use-user-interact.ts`（goal 注入模板 + 搭屏 workflow + 归一化解析；spec `project_develop_docs/specs/computer-use/computer-use-user-interact.md` + design `project_develop_docs/designs/computer-use/computer-use-user-interact.md`）
- 审查专家: `.agents/agents/openhandstools-reviewer.md`（spec 决策表 + 已知坑）
- 测试: `src/openhands-tools/brain-inject.test.ts` + `src/openhands-tools/brain-link.test.ts` + `src/openhands-tools/e2e-mcp.test.ts`（followup 测试已随实现移入 `src/openhands-mcp/commands/followup.test.ts`，plan 27；原 steer 已改名并归档 plan 53 Step 16）
