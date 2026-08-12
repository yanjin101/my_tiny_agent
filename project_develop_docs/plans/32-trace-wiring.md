# Plan: 32-trace-wiring — trace 记录端生产接线（conversations/ + events/）

> 创建日期: 2026-08-12 08:20
> 场景: e2e 实证（2026-08-12 00:11-00:17）trace 记录端未接线——真实壳 goal 会话跑完，`.mypi/traces/conversations/` 无新 trace（只有旧测试残留 conversation-e2e-1.jsonl）、`events/` 目录不存在。spec/design 已定义记录端 B（TraceRecorder）/ C（brain-dashboard 原始事件落盘）但无生产挂载。用户拍板"3：先补 trace 接线再重测"。
> 状态：已完成（2026-08-12：委托 coder agent-109 实现 + 主 agent 验收（verify --strict 全绿）+ 双面对抗式审查 agent-110/111（🔴3/🟡5 全处置）+ postmortem 成对落盘 audits/2026-08-12-trace-wiring-review.md + audits/2026-08-12-trace-wiring-postmortem.md + e2e 重测全判据绿（conversations/ + events/ 真实数据生成 + review 实战））
> 关联 spec: `project_develop_docs/specs/trace.md`（2026-08-12 更新：记录端接线节）
> 关联 design: `project_develop_docs/designs/trace.md`（2026-08-12 更新）
> Blocked by: 31-trace-review（已完成——review 消费端已就位，本 plan 只接线）

## 变更范围

- **记录端 B 挂载（openhands-mcp，http-server 长驻模式）**：
  - `src/openhands-mcp/commands/goal.ts`：goal 会话 client 从 **call 级 → goal 会话级**（goal start 时 `new OpenHandsClient` 持有，goal loop 期间保持连接，不随命令 close；goal stop/cleanup 时 close）——现 runCommand 每次 makeClient → handler → close，需改造 client 生命周期
  - `src/openhands-mcp/http-server.ts`（或 goal 相关）：goal start 时挂 `TraceRecorder({ client, dir: .mypi/traces/conversations/ })`，goal stop/cleanup 时 `dispose` + close client
  - 测试：goal 会话级 client 生命周期 + TraceRecorder 挂载/卸载
- **记录端 C 挂载（brain-dashboard-server 服务端）**：
  - `built-in-cli/service/` 内 brain-dashboard-server：用 **Node 24 全局 WebSocket**（undici 内置，零外部依赖）连壳 `ws://127.0.0.1:8000/sockets/events/{sessionId}` → onmessage 原始事件 append 落盘 `.mypi/traces/events/{sessionId}.jsonl`；轮询壳 REST `/api/sessions` 取 active 会话；幂等重连
  - 不依赖浏览器观测页（原 app.js 转发方案 e2e 实证无效）
  - 测试：WS 连接 + 落盘 + 重连
- **不改动**：trace hook（记录端 A）、`src/openhands-client/` 的 TraceRecorder 本体、trace CLI 消费端、screen-tools/openhands-mcp 其余命令
- **不做**：不新增服务、不改 agent-server、不做 events/ → span 树重建（未来能力，spec 已标）

## 验收标准（必填，可验证）

- [x] 1. e2e 重测：service 带 env 全量 start → cleanup 重置 → goal start（真实壳会话）→ 闭环 → `.mypi/traces/conversations/conversation-{sessionId}.jsonl` 生成真实 run/tool span（非空、字段齐全）
- [x] 2. `.mypi/traces/events/{sessionId}.jsonl` 生成原始事件（brain-dashboard-server 服务端落盘，非浏览器转发）
- [x] 3. `mytiny-trace review conversation-{sessionId} --json` 输出 ReviewResult（totalMs/stepCount/avgStepMs/failedTools 等字段齐全）
- [x] 4. 生命周期正确：goal stop/cleanup 后 recorder dispose + client close（无泄漏——service stop 时 orphans 干净）；CLI 模式行为不受影响
- [x] 5. 全量 `npm run verify --strict` 全绿；`npm run check` 全绿
- [x] 6. 对抗式审查 + postmortem 闭环（audits 成对落盘）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（记录端 B/C 挂载设计已登记 specs/trace.md，2026-08-12）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-12-trace-wiring-review.md）
- [x] postmortem 已落盘 audits/（成对：2026-08-12-trace-wiring-postmortem.md）
- [x] 文档三件套一致（spec/design/plan）
- [x] 模块 README 同步（openhands-mcp + built-in-cli/service/brain-dashboard README）
- [x] AGENTS.md 结构树 + 移植节奏同步（如需）

## 前置条件

- [x] spec 已确认（2026-08-12 更新，check 通过）
- [x] design 已确认（2026-08-12 更新，check 通过）
- [x] 用户拍板：方案 3（先补 trace 接线再重测）+ 记录端 B/C 挂载设计（spec 登记）

## 分步执行

### Step 1: 委托 coder 实现（openhands-mcp 挂 TraceRecorder + brain-dashboard 服务端落盘）

- 文件：`src/openhands-mcp/commands/goal.ts`、`src/openhands-mcp/http-server.ts`（如需）、`built-in-cli/service/` brain-dashboard-server 相关
- 改动：按 spec「记录端接线」节——B：goal 会话级 client 保活 + TraceRecorder 挂载；C：Node 24 全局 WebSocket 连壳落盘 events/
- 验证：单测 + 集成测试；`npm run verify --strict`
- 回滚方式：git revert 实现 commit

### Step 2: 主 agent 验收

- 文件：git diff 审查
- 改动：确认改动范围不越界（不做 spec 外的事）
- 验证：`npm run check` + `npm run verify --strict` + 代码审查

### Step 3: e2e 重测（integration-test-workflow 实例：e2e-trace-restructure-verify.md）

- 文件：`project_develop_docs/instance_workflow/integration-test/e2e-trace-restructure-verify.md`（已含新约束：后台观测 + bug 分流）
- 改动：service 带 env 全量 start → cleanup 重置 → goal start（真实壳）→ 观测闭环（后台 task）→ 验证 conversations/ + events/ 生成 → review 实战
- 验证：实例文件判据表全绿
- 回滚方式：无（测试不改代码；测试中发现 bug → 走 bug-fix-workflow）

### Step 4: 对抗式审查 + postmortem

- 文件：`project_develop_docs/audits/2026-08-12-trace-wiring-review.md` + `project_develop_docs/audits/2026-08-12-trace-wiring-postmortem.md`
- 改动：审查报告 + 复盘（成对）
- 验证：checklist 全勾 → plan 状态改"已完成"
