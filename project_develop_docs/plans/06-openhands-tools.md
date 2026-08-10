# Plan: 06-openhands-tools — cu_*/e2e_* 工具面（MCP server 形态，第三个消费方）

> 创建日期: 2026-08-09 03:50
> 场景: openhands-client 门面 + CLI（04）+ serve（05）落地后，第三个消费方形态——工具面：cu_*（大脑控制小脑，brain-link）+ e2e_*（主 agent 观测，e2e-mcp）。参考源 = MYPI_REF（`openhand_service/tools/brain-control.ts` + `e2e-mcp.ts` + `http-mcp.ts` + `timeout.ts`），按"复制实现 + 适配层解耦"移植；screen 工具服务链路裁剪。
> 状态：已完成（2026-08-09 全部验收标准达成；对抗式审查 agent-12 1🔴+4🟡+9💭 + agent-13 1🔴+5🟡+7💭 已处置，审查报告落盘 audits/2026-08-09-openhands-tools-review.md；cu_run 契约拍板=路径读取注入全文）
> 关联 spec: `project_develop_docs/specs/modules/openhands-tools.md`
> 关联 design: `project_develop_docs/designs/openhands-tools.md`
> Blocked by: 05-openhands-serve（serve 2026-08-10 移除归档，见 `project_develop_docs/archive/serve-removed-2026-08-10/05-openhands-serve.md`）——消费方模式已定，tools 对齐复用

## 变更范围

**新增**（`src/openhands-tools/` 自包含模块，7 文件最小集）：
- `types.ts` — ToolDef/BrainLinkServerOptions/ClientFactory/handleCall（单一事实源）
- `timeout.ts` — withTimeout（零依赖，参考源照搬）
- `http-mcp.ts` — startHttpMcpServer（streamable-http 传输，删盘符硬编码）
- `brain-link.ts` — startBrainLinkServer（手写 stdio MCP，cu_* 11 工具；删 ApprovalPolicy 残留 import；硬编码路径 env 注入）
- `e2e-mcp.ts` — setClientFactory/handleCall（官方 SDK MCP，e2e_* 4 工具；BRAIN_STATE_DIR/SKILL.md/auditsDir env 注入 + 模板内联；**消除 let brainClient 反模式**）
- `brain-link.test.ts` / `e2e-mcp.test.ts` — 测试（参考源照搬 + SKILL.md 内联适配）
- `README.md` — 模块认知

**改动**：`src/test/run-all.ts` 注册 tools 测试；`AGENTS.md` 结构树补 `src/openhands-tools/`；`project_develop_docs/` 索引（designs/README）

**不改动**：`src/openhands-client/` 核心逻辑（只消费门面）；`src/openhands-mcp/` / `src/openhands-serve/`；screen 工具服务链路（dispatch/digest/layout/screen-bridge/throttle/types/mcp-client/entry 等 13 文件——computer-use 链路裁剪，spec 拍板）；`package.json` dependencies（SDK/zod 已装，零新增）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含新模块）
- [x] `npm run test` 通过（brain-link.test.ts + e2e-mcp.test.ts 全绿 + 原有测试不回归）
- [x] `npm run check` 通过（module-structure：src/openhands-tools/types.ts 存在；no-user-path 零违规）
- [x] `npm run verify` 通过（含 verify:decouple / verify:store 断言）
- [x] brain-link.test.ts 全绿：11 个 cu_* 工具面（brain_* 全不在）/ 未知工具 isError / cu_review 白名单内写入 + `../` 越界拒绝（isError + 文件不落盘）
- [x] e2e-mcp.test.ts 全绿：工具面只含 e2e_* / spawn goal+acceptance 必填 / observe 快照 / intervene 三分发 + 未知拒绝 / result errHits 三分支（空=未完成、非空=完成、非 JSON=判定缺失）
- [x] 无 screen 链路 import：`grep -rn "dispatch\|screen-bridge\|digest\|layout\|throttle\|screen-mcp" src/openhands-tools/` 无 import 命中（注释说明可命中）
- [x] 无硬编码路径：`grep -rn "mcp_service\|computer_use_goal_runtime" src/openhands-tools/` 无命中（注释除外）
- [x] 无 `let brainClient` 模块级残留（per-session keyed 状态）
- [x] 门面无反向依赖：`src/openhands-client/index.ts` 无 openhands-tools import
- [x] 零新依赖：package.json dependencies 无新增

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表/成功标准——SKILL.md 内联、brainClient 消除等拍板已登记）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（src/openhands-tools/README 结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步（openhands-tools 06 已移植）
- [x] 坑记录分流（审查报告/已知坑——对抗式审查后填）

## 前置条件

- [x] spec 已确认（`specs/modules/openhands-tools.md`——7 文件最小集 + screen 裁剪 + 不注册拍板）
- [x] design 已确认（`designs/openhands-tools.md`）

## 分步执行

### Step 1: 基础件（types.ts + timeout.ts + http-mcp.ts）
- 文件：`src/openhands-tools/types.ts`、`timeout.ts`、`http-mcp.ts`
- 改动：types.ts 按 design §类型定义；timeout.ts 参考源照搬（零改动）；http-mcp.ts 参考源照搬 + **删 makeLogger 盘符硬编码**（参考源 makeLogger 默认值含盘符，改 env 注入）
- 验证：`npx tsc --noEmit -p src/tsconfig.json` 可编译
- 回滚：`git revert <commit>`

### Step 2: brain-link.ts + brain-link.test.ts
- 文件：`src/openhands-tools/brain-link.ts`、`brain-link.test.ts`
- 改动：参考源照搬 + 适配：删 `ApprovalPolicy` 残留 import；`OH_STATE_DIR`/goal_memory 默认路径改 env 注入（参考源硬编码 `mcp_service/...` 布局）；cu_run 注入 header 泛化（去 screen 工具限定）；`OH_CEREBELLUM_MCP_CONFIG` 留空/不设（screen 未移植）
- 验证：brain-link.test.ts 全绿（虚拟 stdio PairIO，零外部依赖）
- 回滚：`git revert`

### Step 3: e2e-mcp.ts + e2e-mcp.test.ts
- 文件：`src/openhands-tools/e2e-mcp.ts`、`e2e-mcp.test.ts`
- 改动：参考源照搬 + 适配：`BRAIN_STATE_DIR`/SKILL.md 路径/auditsDir 全 env 注入（no-user-path）；**SKILL.md 模板内联为模块常量**（从参考源 computer-use SKILL.md 提取闭环指令，含"闭环流程"字样供测试断言）；**消除 `let brainClient`** → per-session keyed Map（session 结束清理）
- 验证：e2e-mcp.test.ts 全绿（mock client 注入 + 模板内联后 spawn 断言可达）
- 回滚：`git revert`

### Step 4: 测试注册 + 文档同步
- 文件：`src/test/run-all.ts`、`src/openhands-tools/README.md`、`AGENTS.md`、`designs/README.md`
- 改动：run-all.ts 注册 2 个测试；README = 模块认知（结构/API/审查节，reviewer 预留）；AGENTS.md 结构树补目录；designs/README 索引补 06
- 验证：`npm run check` 通过
- 回滚：`git revert`

### Step 5: 闭环验证 + 代码审查 + 对抗式审查
- 文件：全量
- 改动：跑全量 `npm run verify`；code-review skill 自审本次变更；开对抗式审查子 agent（new 实例，建 openhandstools-reviewer + doc-reviewer 文件）
- 验证：verify 全过；验收标准逐条核对；对抗审查 🔴 修复、🟡/💭 落盘 audits/
- 回滚：无（验证失败 → 修复后重跑）
