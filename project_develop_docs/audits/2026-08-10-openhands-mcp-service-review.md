# 审查报告：2026-08-10-openhands-mcp-service-review

> 创建日期: 2026-08-10 21:30
> 场景: plan 27（openhands-mcp service 级 + steer 内部托管 + computer_use → goal_control）双路对抗式审查——openhandscli-reviewer（代码）+ openhandscli-doc-reviewer（文档/流程）；覆盖 plan 26 收尾批次
> 审查对象: plan 27 全部变更（runCommand 抽取 / http-server / steer 移入 / goal_control / service-manager）+ plan 26 收尾
> 结论: 🔴 2 项已处置，🟡 5 项已处置，💭 8 项登记/部分处置——全量 verify 全绿

## 代码审查（openhandscli-reviewer）

### 🔴-1 Windows process.exit(0) + keep-alive 连接 → libuv 断言崩溃（已修）
- **发现**: `main.ts` shutdown + `run-all.ts --only` 路径在 Windows 上 `process.exit(0)` 时，undici 异步关 socket 未完成 → libuv 断言崩溃（exit 127）；全量测试首次 run 也偶发复现
- **处置**（用户批评修正：drain hack → 宏观 loop 机制）:
  - `main.ts` shutdown：去掉 `process.exit(0)` + 100ms drain——`server.close()`（含 closeAllConnections）断开全部连接后，**事件循环无活跃 handle 自然退出**（Node 宏观 loop 机制）；`process.exitCode = 0` 供 service manager 判定
  - `run-all.ts --only`：去掉 `process.exit(0)`——命中设 matched + `process.exitCode = 0` + **return 停止执行**（不再跑后续 runOnly/全量）；未命中 `process.exitCode = 1` + return（不强制 exit）
  - `http-server.test.ts` fetch 加 `connection: close`（断开 keep-alive，防连接堆积）
  - 验证：--only http-server/steer exit 0、未命中 exit 1、全量 exit 0 自然退出（无断言崩溃）

### 🟡-1 http-server 无请求级超时（已修）
- **发现**: `/api/command` 无超时，宕机壳时 handler 无限挂起
- **处置**: `http-server.ts` 用 Promise.race + 30s 超时包装 runCommand（对齐旧 http-mcp 的 30s 包装），超时 → `{status:"error", code:"ERR_OPENHANDS_MCP"}`

### 🟡-2 goal_control 缺参错误码不一致（已修）
- **发现**: start 缺 objective 拦截返回不含 ERR_OPENHANDS_TOOL_GOAL，与后端透传路径不一致
- **处置**: `computer-use.ts` 缺参返回统一 `[ERR_OPENHANDS_TOOL_GOAL]` 前缀；`computer-use.test.ts` 补断言

### 💭 小问题（处置记录）
1. `main.ts --port NaN` → 加 Number.isFinite 校验 + 明确报错（已修）
2. `readJsonBody` 无大小上限 → 本地服务影响小，登记不修
3. `server.once("error")` listen 后吞错误 → 改 `on("error")` + log 分支（已修）
4. args 值未校验 string → 加类型校验（已修）
5. 并发 stateDir 竞态 → 单脑串行实际风险低，design 已登记（service 单命令串行）
6. `JSON.parse(result.out)` 耦合 → 当前全走 ok()/err()，可接受
7. transport App 级复用措辞 → design 已更新（service 形态 per-request transport 与 call 级 client 一致）
8. http-server 不透传 workflowRef → 超范围，登记

## 文档/流程审查（openhandscli-doc-reviewer）

### 🔴-1 plan 26/27 双"进行中"违规（已处置）
- **发现**: plan 26 未收尾（5 项验收未勾）+ plan 27 抢先认领（blocker 26 未解阻）——违反"一次只认领一个 plan"
- **处置**: plan 26 收尾——已完成项勾掉；剩余监督功能项（原 Step 2/3）标注"2026-08-10 术语表重定向，由 plan 27 承接"；状态改"已完成（剩余项转移）"；验收标准 2/3 标重定向、4/6/7 勾完成

### 🟡-1 plan 27 变更范围漏 3 文件（已修）
- **发现**: `service/README.md`、`service.test.ts`、`src/tools/docs/computer-use.md` 实际改动未列入变更范围
- **处置**: plan 27 变更范围补 3 文件 + index.ts 导出同步

### 🟡-2 spec 命令数措辞 15 vs 实际 18（已修）
- **发现**: spec 3 处 + 测试描述名写"15 命令"，实际 18（含 judge/steer_start/steer_status）
- **处置**: spec 成功标准/测试接缝/命令面统一 18（15 基础 + judge + steer_start/steer_status）；openhands-mcp.test.ts 描述名改 18

### 🟡-3 审查专家残留旧模块名 + 决策表行数（已修）
- **发现**: `openhandscli-reviewer.md` 描述"openhands-cli 模块"（已改名 openhands-mcp）；README/agent.md/reviewer 决策表"10 条"（实际 14）
- **处置**: reviewer 描述改 openhands-mcp；决策表行数统一 14

### 💭 小问题（处置记录）
1. computer-use.md 错误码不完整 → 补 ERR_OPENHANDS_TOOL_GOAL + 分层（工具层/命令层）说明（已修）
2. spec"包 runCli" vs design"抽 runCommand"用词漂移 → 语义一致（runCommand = runCli 共享核心），登记统一术语
3. Blocked by 裸名 → 既有惯例，登记后续统一为可解析路径
4. git 暂存区中间态（rename + delete 噪音）→ 提交时 git add -A 归并，登记

## 合规确认（做对的）

- runCommand 抽取零分叉（CLI/HTTP 双入口共享，client call 级 finally close）
- 注册表分发（`if (cmd ===` 仅 help 别名特判）
- 门面单向 / 无 ESM 环 / spawn 裁剪
- steer 迁移完整（sessionOps 直连 + 非终态白名单 + SubagentBridgeError 透传 + 错误码）
- goal_control 改名彻底（无 computerUseTool/OPENHANDS_SERVE_URL/events 残留）
- service-manager：openhands-mcp 8130 注册 + steer-mcp 8127 删除干净（PORTS/ORPHAN_PATTERNS）
- spec 决策表用户原话齐全（4 项 v2 拍板全含"用户"引用）
- 三件套核心措辞一致（openhands-mcp / goal_control / /api/command / 8130 / OPENHANDS_MCP_URL）
- 全量 verify（--strict）全绿：typecheck + test + check 25/25（8 警告 = 7 baseline + 1 存量）

## 验证

- `npm run verify`（--strict）exit 0
- 全量测试连跑 3 次 exit 0（Windows 偶发崩溃修复验证）
- `npm run check` 25/25 0 错误
