# openhands-mcp

OpenHands 控制面——主 agent（大脑）经命令行操控 openhands-client 被管会话（CLI Harness 标准）。移植自参考源 `openhand_service/cli.ts` + `cli-main.ts`（参考源 = MYPI_REF），04 移植：复制实现 + 适配（03 门面签名修正、spawn/mcp-config/readWorkflowVersion 裁剪、命令分发改注册表、help 契约对齐本项目 cli-harness scanner）。**2026-08-10 用户拍板 service 级**（plan 27）：长驻 HTTP JSON API + 内部托管 followup mcp + goal_control 工具（主 agent 工具面）= goal 命令封装。

## 是什么

openhands-client 的**首个消费方**：**18 命令**（help/run/resume/pause/interrupt/status/abort/confirm/finish/fork/navigate/goal/list/result/cleanup/judge/followup_start/followup_status）操控被管会话生命周期 + 官方 goal 后台自治循环 + judge 独立验证 + followup 委派启动（内部托管 followup mcp）。**纯适配层消费**（不做业务判定：无自动审批，confirm = 人工审批命令面）。**不是 LLM agent / 不是壳 / 不是小脑**。**steer_start 已归档（plan 53 Step 16）**——旧 prompt 注入打断式纠偏移 `project_develop_docs/archive/2026-08-15-steer-archived/`，主 agent → 大脑外部注入改走 e2e_steer（e2e-mcp 工具面，独立通道防洗脑）。

**双形态（2026-08-08 用户拍板 + 2026-08-10 v2）**：
- **CLI 形态**：大脑/用户终端敲 `openhands-mcp <command>`——命令分发 = **注册表**（开闭原则：新增命令只加一项，`if (cmd ===` 零命中）
- **service 形态（v2，用户拍板）**：`--http --port` 长驻 HTTP JSON API（service manager 托管 8130）——`POST /api/command {name,args}` → `{status:"ok",data}` / `{status:"error",code,message}`，**包 runCommand 纯函数**（与 CLI 同一套注册表/handler/client 生命周期，零逻辑分叉）
- **内部托管 followup mcp（v2，用户拍板）**：followup_start/followup_status 注册进 openhands-mcp 工具面（独立 steer-mcp server 8127 停用移除）；CLI 形态 `openhands-mcp followup_start --task "..."` 也可用
- **goal_control 工具归属（v2，用户拍板）**：主 agent 工具面 computer_use → **goal_control** = goal 命令封装（后端 `OPENHANDS_MCP_URL`，默认 `http://127.0.0.1:8130`）——**⚠️ 已实现未注册（审查）**：`src/tools/builtins/computer-use/goalControlTool` 未进 `src/index.ts` createTools（主 agent 12 工具无它）；「主 agent 只挂 e2e MCP」约束下不注册（goal 观测走 e2e_*）
- run **完全裁剪 spawn**（tool-service 依赖未移植的 screen-mcp 外设，后续随屏幕工具服务一起移植）
- 参数双支持：`--flag value`（人肉）+ `--json '{"k":"v"}'`（Agent 机器调用）
- **单会话**：stateDir 定位当前会话，无 `--session`（fork 切换后续按需）
- 状态目录默认 `{cwd}/.mypi/openhands`（OPENHANDS_STATE_DIR 可覆盖）

## 模块结构

```
src/openhands-mcp/
├── types.ts              ← 模块类型单一事实源（CliOptions/CliResult/CommandResult/CliCommand/CliContext/CliHelp）
├── output.ts             ← ok/err/snapshotData 共享输出工具（避免 commands → cli 反向 import 环）
├── registry.ts           ← 命令注册表（lifecycle + judgment + goal + judge + followup 聚合，help 由 runCli 特判）
├── commands/
│   ├── lifecycle.ts      ← run/resume/pause/interrupt/status/abort/cleanup
│   ├── judgment.ts       ← confirm/finish/fork/navigate（双支持：位置参数 + --json 键）
│   ├── goal.ts           ← goal(start|stop|resume)/list/result（官方 goal 循环控制）
│   ├── judge.ts          ← judge（spawn/resume judge 会话 → 注入验收标准+trace 分析证据（唯一）→ JSON verdict，plan 21 A 方案）
│   ├── followup.ts       ← followup_start/followup_status（内部托管 followup mcp，plan 27——从 openhands-tools/steer-mcp 移入）
│   └── help.ts           ← buildHelpData（help --json 契约：version:"1.0" + base_dir）
├── cli.ts                ← runCommand（CLI/HTTP 共享纯函数）+ runCli（parseArgs --flag/--json 合并 + 注册表查表 + makeClient + JSON 输出）
├── http-server.ts        ← service 端点（--http --port 长驻；POST /api/command → runCommand → JSON；node:http 原生）
├── main.ts               ← 入口（--http/--port 分支；OPENHANDS_STATE_DIR / OPENHANDS_BASE_URL 环境变量）
├── bin.js                ← 全局命令包装器（tsx spawn main.ts，Windows cmd 通用）
├── openhands-mcp.test.ts ← mock clientFactory 测试（路由/透传/契约/错误码）
├── commands/judge.test.ts ← judge 命令测试（spawn/复用/verdict 解析容错/超时/错误码）
├── commands/followup.test.ts ← followup 委派测试（内部托管，mock sessionOps：spawn/复用/状态映射/错误码）
└── http-server.test.ts   ← HTTP JSON API 测试（真实 server + 端口 0 + mock clientFactory：契约/错误）
```

## 核心 API

- `runCli(args, options)` —— CLI 纯逻辑入口（注入 clientFactory/log 可测）；返回 `{exitCode, out}`（JSON）
- `runCommand(name, flags, positionals, options)` —— **CLI/HTTP 共享纯函数**（plan 27 抽取）：注册表查表 → handler → 结构化 `{status:"ok",data} | {status:"error",code,message}`；makeClient + close 在此完成
- `startHttpApiServer({port, stateDir, projectRoot?, clientFactory?, log?})` —— service 长驻（`POST /api/command {name,args}` → `{status,data}`；HTTP 一律 200 + 业务 status 字段）
- `CliOptions` —— `{stateDir, projectRoot?, workflowRef?, clientFactory?, log?}`
- `makeClient`（cli.ts 内部）—— `OPENHANDS_BASE_URL` → `OpenHandsTransport`（真实壳）；否则 `InMemoryTransport`（骨架/测试）
- 输出契约 —— `{"status":"ok","data":...}` / `{"status":"error","code":"ERR_...","message":"..."}`
- 错误码 —— `ERR_OPENHANDS_MCP_UNKNOWN_CMD` / `ERR_OPENHANDS_MCP_INVALID_PARAMS` / `ERR_MISSING_*`（含 `ERR_MISSING_STEER_TASK*`）/ `ERR_JUDGE_*` / `ERR_SUBAGENT_BRIDGE_*`（followup 复用 openhands-client 导出）/ `ERR_OPENHANDS_MCP`（兜底）

## Scope 归属（04 移植 + plan 27 增量）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例 | **call 级** | 每次命令新建/恢复，状态机从 engine.state 文件恢复，用完即弃（HTTP 每次请求同样 call 级） |
| Transport | **进程级（App）** | CLI 短命进程 = 一次命令一个进程；service 长驻 = 进程级复用；OPENHANDS_BASE_URL 时真实壳连接随进程生命周期 |
| 命令注册表 | **App** | 静态构建（闭包 options），无可变状态 |
| HTTP server | **App（进程）** | --http --port 长驻（service manager 托管 8130）；请求无状态（每请求新建 client） |

## 依赖方向

只 import `src/openhands-client/index.ts`（门面）；门面不反向 import（ESM 环消除，03 决策继承）；模块内部 commands → output/types，无环。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-mcp.md`（v2 service 形态）
- 设计：`project_develop_docs/designs/openhands-mcp.md`（v2）
- 实施：`project_develop_docs/plans/04-openhands-mcp.md` + `project_develop_docs/plans/27-openhands-mcp-service.md`（service 级 + followup 托管 + goal_control）
- 参考源（参考源 = MYPI_REF）：`openhand_service/cli.ts` / `cli-main.ts` / `cli.test.ts`

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandscli-reviewer`（04 spec 决策表 14 条 + 已知坑）
- 文档/流程 → `openhandscli-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- `agent-6`（2026-08-08，04-openhands-mcp 流程/文档审查，resume 自 03 实例）
- `agent-7`（2026-08-08，04-openhands-mcp 代码/spec 对照审查，resume 自 03 实例）——**审查一律 new 实例**（读 `openhandscli-reviewer` / `openhandscli-doc-reviewer` 注入知识，不 resume——resume 实例带"审过"预设对抗衰减，2026-08-09 拍板）；实例 id 仅供追溯，发现已固化在 reviewer 文件"已知坑"节
