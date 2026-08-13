# agent.md: openhands-tools（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: openhands-client 第三个消费方（MCP 工具面形态）——大脑经 cu_* 控制小脑（brain-link，手写 stdio）+ 主 agent 经 e2e_* 观测闭环（e2e-mcp，官方 SDK）。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/openhands-tools.md`（决策表/Scope 原语——本文件引用不复制）
> 关联 README: `src/openhands-tools/README.md`（外部认知——工具描述/API）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| brain-link targets Map（brain-link.ts） | App（进程，per-target） | keyed by "cerebellum"；每 target 独立 client/transport/事件缓冲（环形 200 + 长轮询 waiters） |
| e2e-mcp brainClients Map（e2e-mcp.ts） | Session（keyed by session_id） | per-session keyed client（消除参考源模块级 let brainClient 反模式）；spawn 写、abort/finish 清、observe/intervene/result 复用最近 |
| HTTP/stdio server（http-mcp.ts） | App（进程） | http 长驻（--http --port 8125/8126，service 管理）；每请求新建 McpServer（connect 只能连一次） |

> 明细见 spec §约束 + §核心决策（brainClient 反模式）；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 **cu_\* 工具** → `brain-link.ts` TOOLS 数组 + `call()`/`callCerebellum()` case 分发（10 工具固定；手写 stdio JSON-RPC 2024-11-05）——**注意：cu_save_\* 复盘写点例外，不进 brain-link**（职责域分离，见下）
- 新增 **cu_save_\* 复盘写点工具** → `brain-save-mcp.ts`（独立 stdio MCP，plan 40：cu_save_workflow/cu_save_pitfall/cu_save_audit——命令内写死目标路径，大脑不传 path 零逃逸；官方 SDK McpServer + StdioServerTransport；随大脑会话 spawn，不进 brain-link——brain-link = 控制小脑跨会话，cu_save = 写自己 workspace 文件本地操作）
- 新增 **e2e_\* 工具** → `e2e-mcp.ts` TOOLS 数组 + `handleCall()` switch 分发（官方 SDK McpServer；goals 端点薄封装）；**stop_goal = 命令链**（goal stop + 注入「停止收尾」指令 → 大脑自主停小脑 + 收尾 → 状态核对大脑+小脑全 paused/finished 才返回 ok，`StopGoalCascadeResult{action, brain, cerebellum, ok}`）
- 新增 **computer_use 类 goal 注入** → `computer-use-user-interact.ts`（COMPUTER_USE_USER_INTERACT_TEMPLATE 注入模板 + buildComputerUseGoalInstruction 占位符替换 + buildThreeScreenWorkflow 搭屏 workflow + resolveThreeScreenNorm 归一化解析；e2e_spawn 按 goal 含 computer_use 正则分流注入，非 computer_use 回退通用模板）
- 新增 **传输/共享层** → `http-mcp.ts` startHttpMcpServer（streamable-http；jsonSchemaToZodShape 参数透传）
- 新增 **类型/环境变量** → `types.ts`（ToolDef/BrainLinkServerOptions/ClientFactory + ENV）
- 新增 **判定/介入逻辑** → 不上移本模块（e2e_observe 无副作用、e2e_intervene 仅用户叫停；裁判 = 官方 goal 循环 + errHits 确定性程序）

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. e2e-mcp 客户端状态必须 per-session keyed Map（keyed by session_id）——禁止模块级 `let brainClient` 反模式；setClientFactory 注入时清 Map（测试隔离）
2. cu_run 必须读 workflow 文件注入 instruction（坑 59——不靠小脑自觉读文件；传全文内容会读文件失败）
3. 复盘沉淀（review skill，`.agents/skills/review/SKILL.md`）——cu_review 已移除（plan 40 收尾）：大脑文件写唯一通道 = cu_save_* 三命令（命令内写死路径，不暴露 path 参数）
4. 本模块无 resetTaskState 调用（03 删角色级固定会话；run 内部处理，勿补）
5. 路径全 env 注入（OH_BASE_URL/OH_PROJECT_ROOT/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR）——不硬编码盘符
6. 闭环指令模板内联 GOAL_INSTRUCTION_TEMPLATE 常量（不读外部资产；测试断言"闭环流程"）
7. cu_run 注入 header 泛化——无 screen 工具限定（computer-use 未注册，小脑通用被管会话）
8. 错误码 `ERR_OPENHANDS_TOOLS_*` 前缀（UNKNOWN_TOOL / SAVE_GOALKEY / SAVE_CONTENT / SAVE_UNKNOWN_TOOL——brain-save 三命令）
9. tools/call 抛错 → isError + 消息返回（不崩溃，协议边界）
10. http-mcp 每请求新建 McpServer 实例（connect 只能连一次）；http 长驻 brain-link 必须单例（cu_get_events 长轮询跨请求共享事件缓冲）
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
- 测试: `src/openhands-tools/brain-link.test.ts` + `src/openhands-tools/e2e-mcp.test.ts`（followup 测试已随实现移入 `src/openhands-mcp/commands/followup.test.ts`，plan 27；原 steer 2026-08-13 改名）
