# agent.md: tools（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是工具系统框架——Tool 抽象（类型安全）+ ToolDyn 类型擦除 + ToolRegistry 注册表 + 内置工具集。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/tool-system-v2.md`（Tool/ToolDyn/流式/能力声明——本文件引用不复制）
> 关联 README: `src/tools/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| ToolRegistry（registry.ts） | App | 装配层 createTools 构建并注册内置工具（src/index.ts）；进程级工具集合，自身无业务状态 |
| Tool / toToolDyn（types/tool.ts） | 无状态 | 作者实现类型安全接口，toToolDyn 擦除为运行时 ToolDyn；每次调用新建 |
| state_update（builtins/data/state-update.ts） | Session | 工厂注入 getSession getter 活引用，写 wire 状态记录（恢复走 wire 重放）——工具不自探测 |
| memory_append（builtins/data/memory-append.ts） | Agent | 工厂注入 engramStore + getAgentId（per-Agent），写跨会话 engram |
| mcp_call（builtins/mcp/） | 调用级 | 每次调用拉起 McpClient + finally close（MVP 串行）；配置独立读 config.toml [mcp] 节 |

> 明细见 spec §三/§四 + `designs/tools.md`；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**内置工具** → `builtins/<domain>/` 新文件实现 `Tool<A,O>` + `builtins/index.ts` re-export（不手写 ToolDyn）
- 新增**注册** → 装配层 `src/index.ts` createTools 的 `registry.register(toToolDyn(...))`——tools 模块自身无注册逻辑
- 新增**类型** → `types/` 按职责拆分 + `types.ts` 桶 re-export（签名单一事实源）
- 新增 **CLI 桥接工具** → ⚠️ 已归档（plan 36：`harness/bridge.ts` `registerFromConfig` 死代码处置——零生产消费方，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`；需用时从 archive 取回）
- 新增**工具描述** → `docs/*.md`（`?raw` 注入 description，如 `docs/mcp.md?raw`）
- 新增**流式输出** → `stream/helpers.ts`（terminalOnly/withProgress）

> 接口签名以 `types/` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 实现 `Tool<A,O>`（类型安全 execute），运行时由 `toToolDyn` 统一擦除——不手写 ToolDyn
2. 有状态工具必须工厂注入句柄（getter 活引用）；禁止工具内自探测 agent/session（`new AgentStore()` 已移除——App 级隐式持有反模式）
3. 状态归属决定注入：Session 状态 → 注入 getSession（state_update 写 wire）；Agent 状态 → 注入 engramStore + getAgentId（memory_append 写 engram）
4. 错误返回 `{ isError: true, errorMessage }` 不 throw——registry.execute 兜底捕获异常转 isError（未知工具同样返回 isError 不抛）
5. 工具错误带错误码（mcp_call 用 ERR_MCP_*：DISABLED/SERVER_NOT_FOUND/CALL_FAILED）
6. mcp_call 是概率性/可选通道：失败 isError + hint 不阻断主流程；每次调用 finally close（MVP 串行）
7. 长任务用 ToolStream（terminalOnly/withProgress）增量输出，不阻塞整轮
8. bash 路径检测 env 优先 + 平台推导（helpers/bash-env.ts：KIMI_SHELL_PATH → PATH 推导 → 默认兜底），不新增盘符硬编码
9. 工具注册只发生在装配层 createTools（src/index.ts），不在模块内隐式注册（覆盖会 warn）

## 文档地图

- spec: `project_develop_docs/specs/modules/tool-system-v2.md`（类型/流式/能力声明/测试接缝）
- design: `project_develop_docs/designs/tools.md`（入口文档，架构详述见 spec）
- README: `src/tools/README.md`（外部认知）
- 测试: `src/tools/builtins/mcp/mcp-client.test.ts` + `src/tools/builtins/computer-use/computer-use.test.ts`
- 审查: 无专属 reviewer——按 code-review skill 通用 lens（`.agents/skills/code-review/SKILL.md`）
