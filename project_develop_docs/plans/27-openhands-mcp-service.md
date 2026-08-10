# Plan: 27-openhands-mcp-service — openhands-mcp service 级 + 内部托管 steer mcp + computer_use = goal 封装

> 创建日期: 2026-08-10 21:10
> 场景: 用户拍板（2026-08-10）：① openhands-mcp 是 **service 级**（长驻 HTTP，service manager 托管）② 暴露形态 = **HTTP JSON API**（包 runCli）③ **内部托管 steer mcp**（注册进 openhands-mcp，移除 8127）④ computer_use 工具（主 agent 工具面）= **goal 命令的封装**（后端 openhands-mcp，不用保留 computer_use 名字）。serve 移除（plan 26）后主 agent 会话操控入口回归 openhands-mcp。
> 状态：已完成（2026-08-10 委托 coder 实施 + 主 agent 验收：6 步全完成 + 双路对抗式审查（代码 🔴-1 Windows process.exit 崩溃修复/🟡-1 超时/🟡-2 错误码 + 文档 🔴-1 plan 26 收尾/🟡×3）处置 + 全量 verify 全绿 + postmortem 闭环）
> 关联 spec: `project_develop_docs/specs/modules/openhands-mcp.md`（v2 service 形态）
> 关联 design: `project_develop_docs/designs/openhands-mcp.md`（v2）
> Blocked by: 26-serve-removal（进行中——serve 已删 + 改名已完成；本 plan 承接监督功能落地）

## 变更范围

- 新增：
  - `src/openhands-mcp/http-server.ts`（**service 端点**：`POST /api/command {name,args}` → `{status,data}`；`--http --port` 长驻，service manager 托管）
  - `src/openhands-mcp/commands/steer.ts`（**steer 命令**：steer_start/steer_status——从 openhands-tools/steer-mcp 移入，复用其 sessionOps 直连逻辑）
  - `src/openhands-mcp/http-server.test.ts`（HTTP JSON API 测试：请求 → runCommand → 契约）
  - `src/openhands-mcp/commands/steer.test.ts`（steer 命令测试，从 steer-mcp.test.ts 迁移）
- 修改：
  - `src/openhands-mcp/cli.ts`（**抽 `runCommand(name, flags, positionals, options)` 纯函数**——CLI 与 HTTP 共享，零逻辑分叉）
  - `src/openhands-mcp/registry.ts`（注册 steer 命令）
  - `src/openhands-mcp/main.ts`（service 模式入口：`--http --port` 分支）
  - `built-in-cli/service/service-manager.ts`（**注册 openhands-mcp service**：key `openhands-mcp`，端口 8130，就绪探测 POST /api/command；**移除 steer-mcp 8127**：PORTS.steerMcp 删除、ORPHAN_PATTERNS 调整）
  - `built-in-cli/service/service.test.ts`（断言更新：PORTS.openhandsMcp=8130、无 steerMcp）
  - `built-in-cli/service/README.md`（服务注册表：openhands-mcp 8130 替换 steer-mcp 8127）
  - `src/tools/builtins/computer-use/computer-use.ts`（**工具改名 + goal 封装**：computer_use → **goal_control**；后端 `OPENHANDS_SERVE_URL` → `OPENHANDS_MCP_URL`；action = goal 子操作 start/stop/resume + objective；删除 events/旧 /api/command 映射）
  - `src/tools/builtins/computer-use/computer-use.test.ts`（mock fetch 到 OPENHANDS_MCP_URL，断言 goal 参数透传）
  - `src/tools/builtins/computer-use/index.ts` + `src/tools/builtins/index.ts`（导出 computerUseTool → goalControlTool 同步）
  - `src/tools/docs/computer-use.md`（goal_control 语义文档）
  - `src/test/run-all.ts`（steer 测试注册迁移 + computer-use 测试名）
  - `src/openhands-tools/agent.md` + `README.md`（steer-mcp 移出说明）
  - `src/openhands-mcp/README.md` + `agent.md`（service 模式 + steer 命令 + computer_use 归属）
- 删除：
  - `src/openhands-tools/steer-mcp/`（steer-mcp.ts / steer-mcp.test.ts——逻辑移入 openhands-mcp/commands/steer.ts）
- 文档：
  - AGENTS.md 结构树（openhands-tools 去 steer-mcp 行 + openhands-mcp service 说明）
  - terminology.md（若需补充 openhands-mcp service 端口/端点）

- **工具名（2026-08-10 用户拍板）**：computer_use → **`goal_control`**（主 agent 工具面"下发目标/控制 goal 循环"入口）
- **不改动**：openhands-client 核心逻辑（消费层）；壳（agent-server）；kimi 宿主；goal/judge 命令逻辑（仅注册/复用，不改语义）

## 验收标准（必填，可验证）

- [x] 1. openhands-mcp service 可用：`--http --port` 长驻 + `POST /api/command {name:"goal",args:{action:"start"}}` 返回 `{status,data}`；`npm run check` cli-contract 仍绿（CLI 形态回归不破）
- [x] 2. steer 内部托管：`POST /api/command {name:"steer_start",args:{task}}` + `steer_status` 可用（测试 mock sessionOps 绿——steer 12 用例）；`src/openhands-tools/steer-mcp/` 不存在；service-manager 无 steer-mcp 8127（PORTS.steerMcp 删除）
- [x] 3. runCommand 复用：cli.ts 抽纯函数，bin.js 与 http-server.ts 共享（grep 无重复命令逻辑）
- [x] 4. computer_use 工具改造：goal 语义（start/stop/resume + objective）+ OPENHANDS_MCP_URL；无 OPENHANDS_SERVE_URL/events 残留（src/tools/builtins/computer-use/ 内 grep 零命中）；工具改名 goal_control 生效（原 computer_use 名不再导出）
- [x] 5. service 注册：service-manager serviceDefs 含 openhands-mcp（8130）+ 就绪探测；测试绿（service.test.ts 断言更新）
- [x] 6. 全量 `npm run verify`（--strict）全绿 + 对抗式审查（audits/2026-08-10-openhands-mcp-service-review.md）+ postmortem（audits/2026-08-10-postmortem-openhands-mcp-service.md）闭环

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（v2 service 形态 + steer 托管 + computer_use 封装）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-openhands-mcp-service-review.md，分级全处置）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-openhands-mcp-service.md（成对——先审查后复盘，勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（spec v2 / design v2 / plan 验收措辞一致）
- [x] 模块 README 同步（openhands-mcp service + steer + computer_use 归属；openhands-tools 去 steer-mcp）
- [x] AGENTS.md 结构树同步（openhands-tools 去 steer-mcp + openhands-mcp service）
- [x] 工具改名确认（computer_use → **goal_control**，2026-08-10 用户拍板）

## 前置条件

- [x] spec 已确认（用户 2026-08-10 拍板：service 级 / HTTP JSON API / steer 内部托管 / computer_use = goal 封装）
- [x] design 已确认（v2 service 形态）

## 分步执行

### Step 1: runCommand 抽取（CLI/HTTP 共享）

- cli.ts 抽 `runCommand(name, flags, positionals, options)` → `{status,data} | {status,code,message}`；runCli 调它（help 特判保留在 runCli）
- 验证：现有 openhands-mcp 测试回归绿（22 用例）

### Step 2: steer 命令移入 + 注册

- `src/openhands-tools/steer-mcp/steer-mcp.ts` 的 handleCall（steer_start/steer_status）+ setClientFactory 逻辑 → `src/openhands-mcp/commands/steer.ts`（CliCommand 形态，注入 clientFactory 用 ctx.client）
- registry.ts 注册 steer；steer.test.ts 迁移（mock sessionOps）
- 删 `src/openhands-tools/steer-mcp/`；run-all.ts 注册迁移
- 验证：steer 命令测试绿；steer-mcp 目录不存在

### Step 3: http-server.ts（service 端点）

- `POST /api/command`：body {name,args} → runCommand → JSON 响应；`--http --port` 入口（main.ts 分支）
- http-server.test.ts（mock clientFactory + 真实 HTTP 请求——随机端口）
- 验证：/api/command 契约测试绿

### Step 4: service-manager 注册 + steer 移除

- serviceDefs 加 openhands-mcp（8130，就绪探测 POST /api/command {name:"goal"}）；删 steer-mcp（PORTS.steerMcp、ORPHAN_PATTERNS）
- service.test.ts 断言更新
- 验证：service 测试绿

### Step 5: computer_use 工具改造

- computer-use.ts：改名（goal 语义工具）+ OPENHANDS_MCP_URL + goal 子操作；删 events/OPENHANDS_SERVE_URL
- computer-use.test.ts 改造
- 验证：computer-use 测试绿 + grep OPENHANDS_SERVE_URL/events 零命中（本工具内）

### Step 6: 文档同步 + 全量验证 + 审查 + 闭环

- AGENTS.md 结构树 + openhands-mcp/openhands-tools README + agent.md
- `npm run verify`（--strict）全绿 → 双路对抗式审查 → 处置 → postmortem → 勾 checklist → 标"已完成" → 提交
