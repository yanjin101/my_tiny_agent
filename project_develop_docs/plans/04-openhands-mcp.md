# Plan: 04-openhands-mcp — OpenHands 控制面 CLI（首个消费方）

> 状态：已完成（2026-08-08 全部验收标准达成；对抗式审查 agent-6 2🔴+5🟡+4💭 + agent-7 0🔴+4🟡+8💭 已处置，postmortem 落盘 audits/）
> 创建日期: 2026-08-08 20:25
> 场景: openhands-client 核心骨架（02/03）落地后，首个消费方——大脑经 CLI 操控被管会话。移植参考源 `openhand_service/cli.ts` + `cli-main.ts`（复制实现 + 适配：03 门面签名修正、spawn/mcp-config 裁剪、命令分发改注册表）。
> 关联 spec: `project_develop_docs/specs/modules/openhands-mcp.md`
> 关联 design: `project_develop_docs/designs/openhands-mcp.md`
> Blocked by: `project_develop_docs/plans/archive/openhands-client/02-openhands-client-core.md`（已完成）——核心骨架已落地

## 变更范围

**新增**（`src/openhands-mcp/` 自包含模块）：
- `types.ts` — CliOptions/CliResult/CliCommand/CliContext/CliHelp（单一事实源）
- `registry.ts` — 命令注册表（15 命令：help/run/resume/pause/interrupt/status/abort/confirm/finish/fork/navigate/goal/list/result/cleanup）
- `commands/*.ts`（或单文件分 handler）— 各命令 handler（run/resume/pause/interrupt/status/abort/confirm/finish/fork/navigate/goal/list/result/cleanup/help）
- `cli.ts` — runCli（注册表查表 + 参数解析 --flag/--json + makeClient + JSON 输出 + 错误码）
- `bin.js` — 入口（环境变量 OPENHANDS_STATE_DIR / OPENHANDS_BASE_URL → runCli → stdout + exitCode）
- `openhands-mcp.test.ts` — mock clientFactory 测试（命令路由/参数透传/JSON 契约/错误码/help schema）
- `package.json` — bin 注册 `openhands-mcp`（Windows cmd 三件套随 mytiny 模式：npm run setup 已含 npm link）

**改动**：`src/openhands-client/index.ts` 门面**不新增导出**（保持 03 核心导出）；`AGENTS.md` 结构树补 `src/openhands-mcp/`；`project_develop_docs/` 索引（specs/designs/plans README 如有所需）

**不改动**：`src/openhands-client/` 核心逻辑（状态机/读写模型/事件/transport）——CLI 只消费门面；`tool-service`/`mcp-config`（未移植外设）；`serve`/`cu_*`/`e2e_*`

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含新模块）
- [x] `npm run test` 通过（openhands-mcp.test.ts 全绿 + 原有测试不回归）
- [x] `npm run check` 通过（module-structure：src/openhands-mcp/types.ts 存在；no-user-path 零违规）
- [x] `npm run verify` 通过（含 verify:decouple / verify:store 断言）
- [x] `openhands-mcp help --json` 输出含 version:"1.0"/cli/description/base_dir/commands + 15 命令名（测试断言）
- [x] 注册表落地：`grep -n "if (cmd ===" src/openhands-mcp/` 仅命中 help 别名特判（help/--help/-h，design 明示 runCli 特判），命令分发无命令名分支
- [x] 无 spawn 依赖：`grep -rn "tool-service\|mcp-config" src/openhands-mcp/` 无 import 命中（注释说明可命中）
- [x] 门面无反向依赖：`src/openhands-client/index.ts` 无 openhands-mcp import

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（04 决策表 10 条 + 审查后新增 4 条 + 三审 help 顶层/close 修复）
- [x] 文档三件套一致（design 终态 / plan 验收措辞与实际实现一致——help 特判豁免已同步）
- [x] 模块 README 同步（src/openhands-mcp/README 结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步（openhands-mcp 04 已移植）
- [x] 坑记录分流（04 postmortem + 两轮审查报告 + reviewer 已知坑）

## 前置条件

- [x] spec 已确认（`specs/modules/openhands-mcp.md`，用户拍板命名 + 裁剪）
- [x] design 已确认（`designs/openhands-mcp.md`）

## 分步执行

### Step 1: 模块骨架（types.ts + registry.ts）
- 文件：`src/openhands-mcp/types.ts`、`src/openhands-mcp/registry.ts`
- 改动：types.ts 按 design §类型定义；registry.ts = 命令名 → CliCommand 映射（handler 先 import 自 commands/*）
- 验证：`npx tsc --noEmit -p src/tsconfig.json` 骨架可编译
- 回滚：`git revert <commit>`

### Step 2: 命令 handlers（commands/）
- 文件：`src/openhands-mcp/commands/*.ts`（按命令分组：lifecycle=run/resume/pause/interrupt/abort/cleanup；judgment=confirm/finish/fork/navigate；goal=goal/list/result；help=help）
- 改动：各 handler 从 ctx.client 调对应方法 → snapshotData 投影 → ok()/err()；参考源 cli.ts 命令逻辑照搬，**删 spawn/mcp-config/readWorkflowVersion**，`run` 只做 `client.run({workflowRef,instruction,model,sessionMode,workDir})`
- 验证：编译 + 单测（Step 4）
- 回滚：`git revert`

### Step 3: runCli 主逻辑 + makeClient + bin.js + package.json
- 文件：`src/openhands-mcp/cli.ts`、`src/openhands-mcp/bin.js`、`package.json`
- 改动：cli.ts = parseArgs（--flag/--json 合并）+ registry.lookup + makeClient（OPENHANDS_BASE_URL → OpenHandsTransport 复用单例，否则 InMemory）+ ok/err 输出 + ERR_OPENHANDS_MCP_* 错误码；bin.js = 环境变量解析（OPENHANDS_STATE_DIR 默认 `{cwd}/.mypi/openhands` → mkdirSync → runCli → stdout + exitCode）；package.json bin 加 `"openhands-mcp": "./src/openhands-mcp/bin.js"`
- 验证：`node src/openhands-mcp/bin.js help --json`（项目内跑）输出契约
- 回滚：`git revert`

### Step 4: 测试（openhands-mcp.test.ts）
- 文件：`src/openhands-mcp/openhands-mcp.test.ts` + `src/test/run-all.ts` 注册
- 改动：mock clientFactory（记录调用 + 可控快照），测：help 契约（version:"1.0"/cli/description/**base_dir**/commands + 15 命令名 + params 键不带 `--`）；run --workflow → client.run({workflowRef}) 参数透传；各命令路由命中正确方法；--json 输入合并；**goal/navigate 双支持**（位置参数 `goal start`、`navigate <id>` 与 `--json '{"action":"start"}'`、`{"event_id":"..."}` 等价）；未知命令 → ERR_OPENHANDS_MCP_UNKNOWN_CMD；navigate 缺 event_id → ERR_MISSING_EVENT_ID；goal start 缺 objective → ERR_MISSING_GOAL_OBJECTIVE；输出 JSON 契约
- 验证：`npm run test` 全绿
- 回滚：`git revert`

### Step 5: 闭环验证 + 代码审查
- 文件：`AGENTS.md`（结构树补 src/openhands-mcp/）、索引文档同步
- 改动：结构树补目录；跑全量 `npm run verify`（typecheck + test + check + decouple + store）
- 验证：verify 全过；`npm run check` 20 项 0 错误；验收标准逐条核对
- 回滚：无（验证失败 → 修复后重跑）
