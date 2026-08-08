# Plan: 05-openhands-serve — 大脑介入通道 HTTP 常驻端点（第二个消费方）

> 创建日期: 2026-08-08 18:00
> 场景: openhands-client 核心骨架（02/03）+ 控制面 CLI（04）落地后，第二个消费方——主 agent（大脑）经 HTTP 常驻端点长轮询读被管会话事件、经 POST 命令操控。移植参考源 `openhand_service/serve.ts` + `serve.test.ts`（复制实现 + 适配：03 门面签名、trace-recorder/mcp-config 裁剪、clientFactory 对齐 CLI）。
> 状态：已完成（2026-08-09 全部验收标准达成；对抗式审查 agent-9 0🔴+2🟡+5💭 + agent-10 2🔴+2🟡+3💭 已处置，审查报告落盘 audits/2026-08-09-openhands-serve-review.md；另发现并修复存量 bug computer-use.test.ts 并行 fetch mock 竞态）
> 关联 spec: `project_develop_docs/specs/modules/openhands-serve.md`
> 关联 design: `project_develop_docs/designs/openhands-serve.md`
> Blocked by: `project_develop_docs/plans/04-openhands-cli.md`（已完成）——门面/CLI 消费方模式已定，serve 对齐复用

## 变更范围

**新增**（`src/openhands-serve/` 自包含模块）：
- `types.ts` — ServeOptions/ServeServer/CommandHandler/BufferedEvent（单一事实源）
- `serve.ts` — startServe（HTTP 端点 + 事件缓冲 + 长轮询 + 看门狗 + 命令注册表）+ COMMANDS
- `serve.test.ts` — mock clientFactory + 真实 HTTP（port 0）+ fetch 断言（4 组）
- `README.md` — 模块认知（结构/API/审查节）

**改动**：`src/test/run-all.ts` 注册 serve 测试；`src/tools/builtins/computer-use/computer-use.test.ts` **存量 bug 修复**（并行测试共享 `globalThis.fetch` mock 竞态导致全局 fetch 残留——`test()` 内 `Promise.resolve().then(fn)` 立即入队使多测试交错；改为只注册 + 末尾逐测试串行 await；serve 是全量里第一个依赖真实 fetch 的测试，暴露此坑，必要修复）；`AGENTS.md` 结构树补 `src/openhands-serve/`；`project_develop_docs/` 索引（specs/designs/plans README 如有所需）

**不改动**：`src/openhands-client/` 核心逻辑（只消费门面）；`src/openhands-cli/`（serve 独立消费方，不交互）；`trace-recorder`/`mcp-config`（未移植外设，spec 拍板裁剪）；`cu_*`/`e2e_*`（后续阶段）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含新模块）
- [x] `npm run test` 通过（serve.test.ts 全绿 + 原有测试不回归）
- [x] `npm run check` 通过（module-structure：src/openhands-serve/types.ts 存在；no-user-path 零违规）
- [x] `npm run verify` 通过（含 verify:decouple / verify:store 断言）
- [x] serve.test.ts 6 个 test 全绿：status 无副作用 / command run 快照返回 / 未知命令 404 ERR_OPENHANDS_SERVE_UNKNOWN_CMD / 长轮询（无事件超时返回空 + 有事件即时返回 + seq 前进）/ 看门狗（静默兜底 + 事件驱动不被延后）/ 9 命令分发（含参数透传断言）
- [x] 无 trace-recorder/mcp-config import：`grep -rn "trace-recorder\|mcp-config" src/openhands-serve/` 无 import 命中（注释说明可命中）
- [x] 注册表分发无命令名分支：serve.ts 命令分发无 `if (name ===` 链（Record 查表）
- [x] 门面无反向依赖：`src/openhands-client/index.ts` 无 openhands-serve import
- [x] 零新依赖：package.json dependencies 无新增（node:http 内置）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表/成功标准——审查后补 computer-use 修复声明、测试口径统一，均已同步）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致——测试口径统一 6 个 test）
- [x] 模块 README 同步（src/openhands-serve/README 结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步（openhands-serve 05 已移植——agent-10 🔴-1 已修）
- [x] 坑记录分流（审查报告 audits/2026-08-09-openhands-serve-review.md + reviewer 已知坑 + computer-use 竞态坑）

## 前置条件

- [x] spec 已确认（`specs/modules/openhands-serve.md`——裁剪 trace-recorder/mcp-config 拍板）
- [x] design 已确认（`designs/openhands-serve.md`）

## 分步执行

### Step 1: 模块骨架（types.ts + serve.ts）
- 文件：`src/openhands-serve/types.ts`、`src/openhands-serve/serve.ts`
- 改动：types.ts 按 design §类型定义；serve.ts = startServe（createServer + 3 端点 + eventBuffer 环形 200 + waiters + watchdog + COMMANDS 注册表 9 命令 + close 唤醒 waiters）——参考源 serve.ts 照搬，**删 tracesDir/workflowVersion/recorder/mcpConfig/allowPrefixes**，clientFactory 签名 `(opts:{dir, workflowRef}) => OpenHandsClient` 对齐 CLI
- 验证：`npx tsc --noEmit -p src/tsconfig.json` 骨架可编译
- 回滚：`git revert <commit>`

### Step 2: 测试（serve.test.ts + run-all 注册）
- 文件：`src/openhands-serve/serve.test.ts`、`src/test/run-all.ts`
- 改动：参考源 serve.test.ts 照搬（假 client 记录命令 + triggerEngine）+ run-all.ts 注册；4 组：status 无副作用 / command 分发（9 命令 + 未知 404）/ 长轮询（超时空 + 事件即时 + seq 前进）/ 看门狗（静默兜底 + 事件驱动不被延后）
- 验证：`npm run test` 全绿
- 回滚：`git revert`

### Step 3: 文档同步（README / AGENTS.md / 索引）
- 文件：`src/openhands-serve/README.md`（新建）、`AGENTS.md`（结构树补目录）、`project_develop_docs/` 索引（如所需）
- 改动：README = 模块认知（是什么/结构/API/审查节——审查专家 openhandsserve-reviewer + doc-reviewer 预留）；AGENTS.md 结构树补 `src/openhands-serve/`
- 验证：`npm run check` 通过
- 回滚：`git revert`

### Step 4: 闭环验证 + 代码审查 + 对抗式审查
- 文件：全量
- 改动：跑全量 `npm run verify`；加载 code-review skill 审查本次变更；开对抗式审查子 agent（new 实例，读 reviewer 文件）
- 验证：verify 全过；验收标准逐条核对；对抗审查 🔴 修复、🟡/💭 落盘 audits/
- 回滚：无（验证失败 → 修复后重跑）
