# Plan: 16-brain-dashboard — 观测页收编进本项目（D2 推翻：壳静态目录 → 本项目 serve）

> 创建日期: 2026-08-10 22:30
> 场景: 观测页（brain-dashboard.html v2）一直放在 openhands-sdk 静态目录（外部资产），反复出现"忽略外部资产"问题（acp-hook 未注入 / AgentThoughtChunk 未透传 / 观测页未实现，同一根因：外部资产无清单靠记）。用户拍板 2026-08-10：**前端静态资产不是 SDK 代码，只是恰好放壳目录——收编进本项目**（版本可控 + 随仓库走）；REST 经本项目 serve 消费层端点（复用 openhands-client 调壳，不反代）；WS 直连壳（浏览器 WebSocket 不受 CORS 限制 + 壳无 Origin 校验）。同时登记阶段 3 目标：openhands-sdk 最终 import 为本项目依赖（"外部引用不搬代码"是阶段性决策）。
> 状态：已完成（2026-08-10 实施 + 对抗式审查处置闭环（代码 2🔴+5🟡 全修：EISDIR 崩溃/limit 校验/XSS 转义/路径穿越/spec 同步；文档 1🔴+2🟡 全修：serve spec/design 三件套同步、plan 状态、决策关系行）+ 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/computer-use/brain-dashboard.md`（D2 已更新为"本项目 serve"）
> 关联 design: `project_develop_docs/designs/computer-use/brain-dashboard.md`（§2 部署/§3 数据源/§8 收编待办已同步）
> Blocked by: 15-session-reuse（已完成）——serve.ts 的 client.close()/消费层端点基础已就位；依赖 openhands-client 的 list()/transport 扩展

## 变更范围

- 新增/修改文件：
  - `src/openhands-serve/static/brain-dashboard.html`（**复制**自 openhands-sdk 静态目录，376 行纯静态；适配 REST 路径改本项目 serve）
  - `src/openhands-serve/serve.ts`（静态托管 `/static/*` + `GET /api/sessions` + `GET /api/sessions/{id}/events`）
  - `src/openhands-serve/types.ts`（ServeOptions 加 shellBaseUrl 等）
  - `src/openhands-client/transport-openhands.ts`（补 `sessionEventsSearch`：映射壳 `GET /api/conversations/{id}/events/search`）
  - `src/openhands-client/types.ts`（ITransport 加 sessionEventsSearch 签名）
  - `src/openhands-client/transport.ts`（InMemoryTransport 实现）
  - `src/openhands-serve/serve.test.ts`（新端点测试）
  - 文档：`AGENTS.md` 结构树补 `src/openhands-serve/static/`；外部资产登记（阶段 3 import 目标）
- 不改动：壳代码（openhands-sdk 不 fork，AgentThoughtChunk 透传仍为外部待办）；WS 通道（serve 不实现 WS server——观测页直连壳，零新依赖）

## 验收标准（必填，可验证）

- [x] 1. `src/openhands-serve/static/brain-dashboard.html` 存在（观测页资产归本项目）
- [x] 2. serve 起后 `GET /static/brain-dashboard.html` 返回 200（静态托管，不再依赖壳静态宿主；含 SHELL_BASE_URL 注入 + 路径穿越防护 + EISDIR 防护）
- [x] 3. `GET /api/sessions` 返回两会话列表（client.list() 调壳 conversations/search）
- [x] 4. `GET /api/sessions/{id}/events` 返回历史事件（transport.sessionEventsSearch 映射壳 events/search）
- [x] 5. 观测页 REST 走本项目 serve 同源（无 CORS）；WS 直连壳（SHELL_BASE_URL env 注入）
- [x] 6. 全量测试通过（serve 11 + transport 16）+ check 24/24 + 对抗式审查处置闭环（2🔴+5🟡 代码 + 1🔴+2🟡 文档全修）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策表/成功标准——D2 推翻已登记 brain-dashboard spec 决策表 + serve 模块 spec 端点/错误码/接口定义同步）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/2026-08-10-brain-dashboard-review.md，结论回填 plan）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-brain-dashboard.md（复盘与审查报告成对——先审查后复盘，两项各自独立勾选；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节——serve README 6 端点/9→11 test/新错误码）
- [x] AGENTS.md 结构树 + 移植节奏同步（openhands-serve 补 static/ 托管 + 观测页收编 2026-08-10）

## 前置条件

- [x] spec 已确认（D2 推翻已更新决策表，用户拍板收编）
- [x] design 已确认（§2/§3/§8 已同步）

## 分步执行

### Step 1: 观测页 HTML 复制进本项目

- 文件：`src/openhands-serve/static/brain-dashboard.html`
- 改动：`cp` 自 `openhands-sdk/scripts/agent_server_ui/static/brain-dashboard.html`（382 行纯静态，参考源路径 env 定位）；适配：`const BASE = ""` 保持（页面从本项目 serve 加载 → 同源）；WS 地址改 `ws://${SHELL_BASE_URL}/sockets/events/{id}`（env 注入壳地址，页面读 `window.SHELL_BASE_URL` 或 `${location.hostname}:8000` 默认）
- 验证：文件存在 + grep 无硬编码盘符（no-user-path）

### Step 2: transport 补 sessionEventsSearch

- 文件：`src/openhands-client/types.ts`（ITransport 加 `sessionEventsSearch(opts: {sessionId, limit?})`）+ `transport-openhands.ts`（映射壳 `GET /api/conversations/{id}/events/search?limit=N`）+ `transport.ts`（InMemory 返回预置/空）
- 验证：transport-openhands.test 补映射断言

### Step 3: serve 加静态托管 + REST 端点

- 文件：`src/openhands-serve/serve.ts` + `types.ts`
- 改动：
  - ServeOptions 加 `staticDir?: string`（默认 `src/openhands-serve/static/`）+ `shellBaseUrl?: string`（env `SHELL_BASE_URL`）
  - `GET /static/*` → 读静态目录文件返回（Content-Type 按扩展名；缺省 html）
  - `GET /api/sessions` → `client.list()` 投影 `{sessionId, executionStatus, title, updatedAt}`
  - `GET /api/sessions/{id}/events?limit=N` → `transport.sessionEventsSearch`
- 验证：serve.test 补三端点测试（mock client）

### Step 4: 测试 + check

- 文件：serve.test.ts + transport-openhands.test.ts
- 改动：静态托管（写临时 html 文件 → GET 断言）、/api/sessions（mock list）、/api/sessions/{id}/events（mock transport）
- 验证：`npm run test` + `npm run check`

### Step 5: 对抗式审查 + 外部资产登记

- 文件：审查报告落盘 audits/ + AGENTS.md 结构树 + 外部资产登记（阶段 3 import 目标）
- 验证：check 全绿 + plan 闭环

## 回滚方式

- `git revert` 对应提交（serve 新端点/transport 扩展/静态托管可整体回退）
- 观测页 HTML 保留（资产归本项目，不因回滚丢）
- D2 推翻回退 = spec 决策表还原"壳静态目录"（需用户拍板，收编方向已确认不回退）
