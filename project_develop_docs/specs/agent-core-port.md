# Agent 核心接口移植规格（scope 原语解耦重构）

> 创建日期: 2026-08-08 01:50
> 场景: my_tiny_agent 从零重写，src/ 为空。用户要求"尽量复制原项目资产，把原项目接口解耦做好，依据 agent.md 设计原则 scope 原语做重构移植"——把旧 mypi 的 agent 核心接口（参考源 = MYPI_REF）整体复制到新项目，按 Scope 原语（App/Workspace/Session/Agent）解耦改造后作为本项目 agent 运行的起点。

## 业务场景

新项目需要一个可运行的 agent 核心（Agent React Loop + 工具系统 + 会话/记忆 + hooks + TUI），而旧 mypi 已经验证过一套完整实现（mypi-agent-core，参考源）。用户决策：**复制实现 + 解耦改造**（不照搬 AGENTS.md"从零重写"的旧约——本次任务以用户明示"尽量复制原项目资产"为准），把已验证的接口资产迁过来，同时修掉其中的 scope 归属反模式，使新项目 src/ 符合项目 AGENTS.md 的模块生命周期 Scope 分类。

## 功能范围

### 什么要做

- 复制 agent 核心全部源码到 `src/`（agent/llm/parser/config/session/types/slash-commands/compaction/agent-profiles/cli-harness/hooks/memory/subagent-runtime/tui/tools + tools/docs/*.md + src 内 9 个 .test.ts）
- 复制核心测试 `test/`、构建配置 `tsconfig.json`、TUI 依赖 `@earendil-works/pi-tui`
- 复制启动壳与角色定义（`bin/` loader → `src/bin/`；`profiles/` → `src/profiles/`，适配本项目根目录白名单）
- 按 Scope 原语解耦改造：
  - `state-update` / `memory-append` 工具：内部 `new AgentStore()` + `findResumeTarget(cwd)` 自探测（App 级隐式持有反模式）→ **工厂注入**（per-Session/per-Agent 句柄）
  - 修复 `state-update.ts` 的 `process.cwd()` bug（应用注入的 cwd）
- 存储位置改造（用户拍板）：`~/.mypi/agents`（用户主目录）→ `{projectRoot}/.mypi/agents`（项目内）
- resume 适配：workspace 匹配键用 `getProjectRoot()`，保证子目录启动可恢复
- 硬编码路径清理（本项目 `no-user-path` 硬规则）：config.toml 路径、bash.exe 路径、错误提示文本
- module-boundaries 红线迁移（`*`→`hooks`、`tui`→`*`）进 check.config.json
- 闭环自测命令 `npm run verify`（typecheck + test + check + 解耦断言）

### 什么不做（Out of Scope，必填）

- **外设接口**（openhand_service / mcp_service / computer-use 工具接口）——本次只移植 agent 核心；`computer-use.ts` 随 src 复制但保持未注册（预留原语，不引入外设依赖）
- check 引擎迁移（`built-in-cli/check/` 本项目已迁移，直接复用，不复制原核心内嵌的 check）
- `@modelcontextprotocol/sdk` 依赖（原核心声明但未使用，不引入）
- hook 可阻断化（hooks.md 规格中的待办，不在本次范围）
- TUI 之外的任何新 UI/新功能

## 约束

- 复制必须忠实（先整体复制，再做最小解耦改动），不能边复制边发明
- 解耦改造以 Scope 原语为唯一依据：App（全局 registry）/ Workspace（工作区）/ Session（一次会话）/ Agent（一个 agent 身份）
- 模块依赖红线：`*` → `hooks`（仅装配层可 import hooks）、`tui` → `*`（TUI 零业务依赖）
- 本项目硬规则：根目录白名单（无 bin/、profiles/ 平级）、no-user-path（文档+代码无盘符/用户主目录硬编码）、每模块 types.ts
- 运行环境：Windows / Git Bash / node（tsx 运行，无需编译产物）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 移植范围 | 仅 agent 核心接口（Agent/Session/LLM/Tools/Hooks/Memory/TUI/Subagent） | 用户确认"仅 agent 核心接口"，外设后续再做 | §功能范围 |
| 复制策略 | 复制实现 + 解耦改造（非从零重写） | 用户确认"尽量复制原项目资产"优先于 AGENTS.md"从零重写"旧约 | §功能范围 |
| 存储位置 | `{projectRoot}/.mypi/agents`（项目内） | 用户拍板（排除了用户主目录 `~/.mypi/agents` 与默认 `session_<uuid>` 模式） | §存储与 resume 设计 |
| 解耦方式 | state-update / memory-append 改工厂注入（句柄注入），非上下文扩展 | ToolCallContext 已带 `source` 字段可扩展，但工具状态归属应按 Session/Agent 实例注入，不靠运行时自探测 | §解耦改造 |
| memory 形态 | 无 sqlite：AgentState 是 wire.jsonl 中的 `state_update` 记录，重放派生 | 原项目无 sqlite 依赖（代码取证）；"session.db state 表"是设计残留注释 | §存储与 resume 设计 |
| resume 机制 | 启动自动恢复（findResumeTarget）+ /resume 手动切换（wire 重放窗口/状态/engram 注入） | 原项目已验证机制，保留；workspace 匹配键改项目根 | §存储与 resume 设计 |
| 验收标准 | 可运行 + 测试通过（typecheck/test/check/verify 全绿 + 解耦断言） | 用户确认 | §成功标准 |

## 测试接缝（Seam，大功能必填）

- 解耦改造的验证接缝 = **`test/state-update.test.ts` + `src/memory/*.test.ts`**（注入句柄后 state/memory 工具行为断言）+ **grep 静态断言**（`src/tools/builtins/data/` 无 `new AgentStore`/`new SessionManager`）
- 存储位置与 resume 的验证接缝 = **`src/memory/agent-store.test.ts`**（defaultAgentsDir 返回项目内路径）+ 二次启动冒烟（"已自动恢复"日志）
- 全量验收 = **`npm run verify`**（typecheck + test + check + 解耦断言一次跑完）

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 移植范围 | 仅核心 / 核心+外设 / 仅接口骨架 | 仅 agent 核心接口 | 用户选"仅 agent 核心接口"——外设接口（openhand_service/mcp_service/computer-use）是消费层配套，后续单独处理；范围聚焦才能在本轮把解耦做扎实 |
| 2 | 复制策略 | 复制实现+改造 / 只复制签名重写 / 仅骨架 | 复制实现+解耦改造 | 用户选"复制实现+解耦改造"——原实现已通过测试验证，重写会丢失已验证逻辑；AGENTS.md"从零重写"是旧项目语境，本次以用户明示为准 |
| 3 | session 存储位置 | 用户主目录 ~/.mypi/agents / 项目内 .mypi/agents / 项目内 session_<uuid> | 项目内 .mypi/agents | 用户拍板项目内——换项目即换 agent 记忆空间，项目自包含；排除主目录（跨项目共享会串上下文）；排除 session_<uuid> 模式（agent 身份连续性强于会话级） |
| 4 | AgentState 存储 | sqlite / wire.jsonl 记录 | wire.jsonl `state_update` 记录 | 原项目无 sqlite 依赖，"session.db"注释是 roadmap 残留；wire 重放派生符合单一事实源，避免双写 |
| 5 | resume 匹配键 | process.cwd() / getProjectRoot() | getProjectRoot() ?? process.cwd() | 原代码用 process.cwd()——子目录启动会匹配失败；项目根一致即同一项目，保证任意子目录启动可恢复 |
| 6 | 工具状态注入方式 | 工厂注入（createXxxTool(session)）/ ToolCallContext 扩展 | 工厂注入 | 工具实例在装配层构造，闭包持有 per-Session/per-Agent 句柄，最贴近"状态身份 keyed by sessionId/agentId"；ToolCallContext 扩展会把句柄塞进每次调用的参数面，耦合更重 |
| 7 | 启动壳/角色文件位置 | 根级 bin/、profiles/ / src/ 内移 | src/bin/、src/profiles/ | 根目录白名单不允许 bin/、profiles/ 平级（AGENTS.md 硬规则），内移 src/ 且同步调整 loader 相对路径 |

## 接口定义

移植后 src/ 对外暴露的核心接口（继承原项目，见 design `designs/agent-core-port.md` §类型定义）：

- `Agent(config: AgentConfig, tools: ToolRegistry)` —— run/subscribe/abort/updateSystemPrompt
- `SessionManager(baseDir, {dir})` —— init/log/readWire/loadMessages/getState/getWindow/setTitle
- `ToolRegistry` —— register/get/list/listByScope/execute/getOpenAITools/getToolDescriptions
- `createStateUpdateTool(getSession: () => SessionManager)`（改造后新增）—— 工作记忆写 wire（getter 活引用，容器切换跟随）
- `createMemoryAppendTool(engramStore: IEngramStore, getAgentId: () => string)`（改造后新增）—— 跨会话记忆追加（getter 活引用）
- hooks：`loadHooks(dir)` / `HookRegistry` / `createHookBridge(agent, registry, options)` / `createCompatDispatcher`
- memory：`AgentStore` / `EngramStore` / `defaultAgentsDir()`（项目内）/ `isValidAgentId`
- subagent：`executeSubagent(profile, task, tools, maxRounds?)` / `executeSubagents`
- 装配：`src/index.ts main()`（loadConfig → memory 恢复 → createTools(注入) → Agent → TUI → hooks → slash 分发）

## 成功标准

- [ ] `npm run typecheck` 通过（tsc --noEmit 零错误）
- [ ] `npm run test` 通过（迁移核心测试全绿）
- [ ] `npm run check` 通过（no-user-path 零违规；moduleBoundaries 红线生效）
- [ ] 解耦断言：`grep -rn "new AgentStore\|new SessionManager" src/tools/builtins/data/` 零命中
- [ ] 存储位置：`defaultAgentsDir()` 返回项目内路径；冒烟后 `{projectRoot}/.mypi/agents/` 有 agent 目录
- [ ] resume：二次启动自动恢复同一 agent（"已自动恢复"日志）
- [ ] `npm run verify` 一次通过（闭环验证所有原始目标）

## 待办/开放问题

- 无（存储位置、resume、解耦方式均已由用户拍板）
