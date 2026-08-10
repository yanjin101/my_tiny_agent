# openhands-cli

OpenHands 控制面 CLI——主 agent（大脑）经命令行操控 openhands-client 被管会话（CLI Harness 标准）。移植自参考源 `openhand_service/cli.ts` + `cli-main.ts`（参考源 = MYPI_REF），04 移植：复制实现 + 适配（03 门面签名修正、spawn/mcp-config/readWorkflowVersion 裁剪、命令分发改注册表、help 契约对齐本项目 cli-harness scanner）。

## 是什么

openhands-client 的**首个消费方**：16 命令（help/run/resume/pause/interrupt/status/abort/confirm/finish/fork/navigate/goal/list/result/cleanup/judge）操控被管会话生命周期 + 官方 goal 后台自治循环 + judge 独立验证。**纯适配层消费**（不做业务判定：无自动审批，confirm = 人工审批命令面）。**不是 LLM agent / 不是壳 / 不是小脑**。

**定位（2026-08-08 用户拍板）**：
- 命令分发 = **注册表**（开闭原则：新增命令只加一项，`if (cmd ===` 零命中）
- run **完全裁剪 spawn**（tool-service 依赖未移植的 screen-mcp 外设，后续随屏幕工具服务一起移植）
- 参数双支持：`--flag value`（人肉）+ `--json '{"k":"v"}'`（Agent 机器调用）
- **单会话**：stateDir 定位当前会话，无 `--session`（fork 切换后续按需）
- 状态目录默认 `{cwd}/.mypi/openhands`（OPENHANDS_STATE_DIR 可覆盖）

## 模块结构

```
src/openhands-cli/
├── types.ts              ← 模块类型单一事实源（CliOptions/CliResult/CliCommand/CliContext/CliHelp）
├── output.ts             ← ok/err/snapshotData 共享输出工具（避免 commands → cli 反向 import 环）
├── registry.ts           ← 命令注册表（lifecycle + judgment + goal + judge 聚合，help 由 runCli 特判）
├── commands/
│   ├── lifecycle.ts      ← run/resume/pause/interrupt/status/abort/cleanup
│   ├── judgment.ts       ← confirm/finish/fork/navigate（双支持：位置参数 + --json 键）
│   ├── goal.ts           ← goal(start|stop|resume)/list/result（官方 goal 循环控制）
│   ├── judge.ts          ← judge（spawn/resume judge 会话 → 注入验收标准+trace 分析证据（唯一）→ JSON verdict，plan 21 A 方案）
│   └── help.ts           ← buildHelpData（help --json 契约：version:"1.0" + base_dir）
├── cli.ts                ← runCli（parseArgs --flag/--json 合并 + 注册表查表 + makeClient + JSON 输出）
├── main.ts               ← 入口（OPENHANDS_STATE_DIR / OPENHANDS_BASE_URL 环境变量）
├── bin.js                ← 全局命令包装器（tsx spawn main.ts，Windows cmd 通用）
├── openhands-cli.test.ts ← mock clientFactory 测试（路由/透传/契约/错误码）
└── commands/judge.test.ts ← judge 命令测试（spawn/复用/verdict 解析容错/超时/错误码）
```

## 核心 API

- `runCli(args, options)` —— 纯逻辑主入口（注入 clientFactory/log 可测）；返回 `{exitCode, out}`（JSON）
- `CliOptions` —— `{stateDir, projectRoot?, workflowRef?, clientFactory?, log?}`
- `makeClient`（cli.ts 内部）—— `OPENHANDS_BASE_URL` → `OpenHandsTransport`（真实壳）；否则 `InMemoryTransport`（骨架/测试）
- 输出契约 —— `{"status":"ok","data":...}` / `{"status":"error","code":"ERR_...","message":"..."}`
- 错误码 —— `ERR_OPENHANDS_CLI_UNKNOWN_CMD` / `ERR_OPENHANDS_CLI_INVALID_PARAMS` / `ERR_MISSING_*` / `ERR_JUDGE_VERDICT_MALFORMED` / `ERR_JUDGE_TIMEOUT` / `ERR_JUDGE_TRACE_UNAVAILABLE` / `ERR_OPENHANDS_CLI`（兜底）

## Scope 归属（04 移植）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient 实例 | **call 级** | 每次命令新建/恢复，状态机从 engine.state 文件恢复，用完即弃 |
| Transport | **进程级（App）** | CLI 短命进程 = 一次命令一个进程；OPENHANDS_BASE_URL 时真实壳连接随进程生命周期 |
| 命令注册表 | **App** | 静态构建（闭包 options），无可变状态 |

## 依赖方向

只 import `src/openhands-client/index.ts`（门面）；门面不反向 import（ESM 环消除，03 决策继承）；模块内部 commands → output/types，无环。

## 详细设计

- 规格：`project_develop_docs/specs/modules/openhands-cli.md`
- 设计：`project_develop_docs/designs/openhands-cli.md`
- 实施：`project_develop_docs/plans/04-openhands-cli.md`
- 参考源（参考源 = MYPI_REF）：`openhand_service/cli.ts` / `cli-main.ts` / `cli.test.ts`

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandscli-reviewer`（04 spec 决策表 10 条 + 已知坑）
- 文档/流程 → `openhandscli-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- `agent-6`（2026-08-08，04-openhands-cli 流程/文档审查，resume 自 03 实例）
- `agent-7`（2026-08-08，04-openhands-cli 代码/spec 对照审查，resume 自 03 实例）——**审查一律 new 实例**（读 `openhandscli-reviewer` / `openhandscli-doc-reviewer` 注入知识，不 resume——resume 实例带"审过"预设对抗衰减，2026-08-09 拍板）；实例 id 仅供追溯，发现已固化在 reviewer 文件"已知坑"节
