# devlog: tools（模块过程记忆——决策/坑/演进/未决）

> 本文件是 tools 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **mcpCallTool 已实现未注册**（README 标注）：mcp_call 工具（builtins/mcp/）实现完成但未进装配层 createTools——mcp-client.ts 被 screen-tools 复用（活）；注册与否由主 agent 定。
- **goalControlTool 未注册关联**：computer-use 工具面 goal 封装已实现未注册（见 openhands-mcp devlog）——「主 agent 只挂 e2e MCP」约束下不注册。

## 决策记录

- **Tool/ToolDyn 类型擦除**：作者实现类型安全 `Tool<A,O>`（execute），运行时由 toToolDyn 统一擦除为 JSON-in/JSON-out——不手写 ToolDyn。
- **工厂注入句柄（getter 活引用）**（plan 01 改造）：state_update 注入 getSession（Session 状态）、memory_append 注入 engramStore + getAgentId（Agent 状态）——**删 `new AgentStore()` 自探测**（App 级隐式持有反模式；工具不自探测 agent/session）。
- **错误返回 isError 不 throw**：registry.execute 兜底捕获异常转 isError；未知工具同样返回 isError（不崩溃）。
- **mcp_call 是概率性/可选通道**：失败 isError + hint 不阻断主流程；每次调用 finally close（MVP 串行）。
- **注册只在装配层**：createTools（src/index.ts）统一注册，模块内不隐式注册（覆盖会 warn）。

## 坑记录

- **坑：harness/bridge.ts 死代码**（plan 36 归档）：registerFromConfig（CLI 桥接工具包装）零生产消费方——与 cli-harness scanner 同链死代码，已归档。预防：README 标注 ⚠️，需用时从 `project_develop_docs/archive/2026-08-12-dead-code/` 取回，勿从零重写。
- **坑：工具自探测反模式**（plan 01 改造）：记忆工具 `new AgentStore()` 模块级隐式持有 = App 级状态泄漏——统一工厂注入句柄（getter 活引用，容器切换后仍指向当前 agent/session）。

## 演进里程碑

- **2026-08-12（plan 36）**：harness/bridge.ts 归档（CLI 桥接工具——与 cli-harness scanner 同链死代码）
- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植 + 注入句柄改造（state-update/memory-append 删自探测、修 process.cwd bug）；tool-system-v2 spec 配套
