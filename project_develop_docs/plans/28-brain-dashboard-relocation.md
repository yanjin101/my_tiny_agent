# Plan: 28-brain-dashboard-relocation — 观测页重建（openhands-client 模块）+ service manager 静态托管

> 创建日期: 2026-08-11 10:13
> 场景: 观测页随 serve 移除已删除（plan 26，L34 留"待确认终态"）。用户拍板（2026-08-11）：**观测页归 openhands-client 模块（壳的人眼消费面 = 消费层同域）+ service manager 静态托管（内容与进程分离，同 screen-tools/screen-mcp 分工）**。本 plan 承接重建：`src/openhands-client/brain-dashboard/` + service manager 新增 brain-dashboard 服务（8124）。
> 状态：已完成（2026-08-11 委托 coder agent-97 实现 + 主 agent 验收（verify 全绿 + git diff 检查）+ 对抗式审查 agent-98 处置闭环（🔴3 文档同步 + 🟡6 代码修复 + 🟡1 登记待办）+ postmortem 成对落盘 audits/2026-08-11-brain-dashboard-{review,postmortem}.md）
> 关联 spec: `project_develop_docs/specs/computer-use/brain-dashboard.md`（D2 已更新 2026-08-11 拍板）
> 关联 design: `project_develop_docs/designs/computer-use/brain-dashboard.md`（§2/§6/§8 已更新）
> Blocked by: 26-serve-removal（已完成——serve 移除后观测页去处已拍板）

## 变更范围

- 新增（观测页资产，openhands-client 模块）：
  - `src/openhands-client/brain-dashboard/brain-dashboard.html`（重建版：顶部状态区 + 左小脑执行面板 + 右大脑思考面板，§2.1/§4.3 映射；参考 serve 时代版本 + plan 19 验证链路，serve 版见 git 历史）
  - `src/openhands-client/brain-dashboard/`（若需 app.js/style.css 拆文件，随页面结构定）
- 新增/修改（service manager 静态托管）：
  - `built-in-cli/service/service-manager.ts`：`PORTS` 加 `brainDashboard: 8124`；`serviceDefs` 新增 brain-dashboard 服务（node:http 静态托管 `src/openhands-client/brain-dashboard/` + `/api/sessions` + `/api/sessions/{id}/events` 消费层端点——**不 import openhands-client**（module-boundaries 红线，built-in-cli 独立包）：薄转发壳 REST（`/api/conversations/search` + `/api/conversations/{id}/events/search`），浏览器同源无 CORS；壳不可达时端点返回结构化错误可查）
  - `built-in-cli/service/service.test.ts`：新增服务定义测试（8124 端口 / 命令 / 就绪探测）
  - `built-in-cli/service/README.md`：服务注册表加 brain-dashboard（8124）
- 文档同步：
  - `AGENTS.md` 结构树：`src/openhands-client/` 描述补"brain-dashboard/ 观测页资产（2026-08-11 重定位）"；`built-in-cli/service/` 描述补"brain-dashboard 静态托管（8124）"
  - spec/design 已更新（D2 拍板 + 部署/依赖/待办）——本 plan 实施后回查一致性

- **实现方式：委托 coder subagent**（openhands-client agent.md 作任务书 + service 模块规范）→ 主 agent 验收
- **不改动**：openhands-client 核心逻辑（消费层封装）；壳（agent-server）；screen-tools/screen-mcp；其他 service

## 验收标准（必填，可验证）

- [x] 1. 观测页资产存在：`src/openhands-client/brain-dashboard/brain-dashboard.html`（重建版，消费壳 REST/WS；会话选择 + 双面板 + 时间戳）
- [x] 2. service manager 注册 brain-dashboard：`serviceDefs` 含 8124；`service start` 后 `http://127.0.0.1:8124/brain-dashboard.html` 返回 200（静态托管生效）
- [x] 3. 消费层端点：`GET /api/sessions` 列两会话（薄转发壳 conversations/search）；`GET /api/sessions/{id}/events` 返回历史事件；壳未启动时返回结构化错误（可查，不崩）
- [x] 4. 测试绿：service.test 新增 brain-dashboard 定义测试通过；全量 `npm run verify`（--strict）全绿（含 check 25 项）
- [x] 5. 文档一致：service README 注册表 + AGENTS.md 结构树同步；spec/design 回查无残留 serve 引用（`grep -rn "openhands-serve\|17892" src/openhands-client/brain-dashboard/ built-in-cli/service/` 零命中）
- [x] 6. 对抗式审查 + postmortem 闭环（audits 成对落盘）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（D2 拍板 2026-08-11 已更新）
- [x] 对抗式审查已执行（审查报告落盘 audits/）
- [x] postmortem 已落盘 audits/（成对）
- [x] 文档三件套一致（spec/design/plan）
- [x] 模块 README 同步（service README 注册表）
- [x] AGENTS.md 结构树同步（openhands-client + service 描述）

## 前置条件

- [x] spec 已确认（D2 拍板：观测页归 openhands-client 模块 + service manager 静态托管，2026-08-11 用户确认）
- [x] design 已确认（§2 部署/§6 依赖/§8 待办已更新）

## 分步执行

### Step 1: 重建观测页（openhands-client 模块资产）

- 写 `src/openhands-client/brain-dashboard/brain-dashboard.html`（+ 拆分 js/css 按需）：
  - 顶部状态区（两会话状态 + 当前阶段 + 连接指示）+ 左小脑执行面板 + 右大脑思考面板（spec §2.1/§4.3 映射）
  - REST 走托管服务同源（`/api/sessions`、`/api/sessions/{id}/events`）；WS 直连壳（`SHELL_BASE_URL` env 注入，默认 `ws://127.0.0.1:8000`）
  - 事件 → 面板映射：state_update（小脑）/ tool_call（screen_*）/ agent_message_chunk / **agent_thought_chunk（大脑思考，plan 19 已验证链路）**
  - 时间戳行 + 双列呈现（design §5），小白可读（阶段/状态/结论大字）
- 参考：serve 时代版本（git 历史 `src/openhands-serve/static/brain-dashboard.html`）+ plan 19 验证证据
- 验证：静态文件存在；语法自检（浏览器打开 200 / node 检查 JS 语法）

### Step 2: service manager 加 brain-dashboard 静态托管服务

- `PORTS` 加 `brainDashboard: 8124`；`serviceDefs` 新增：
  - 命令 = node:http 静态托管入口（`built-in-cli/service/brain-dashboard-server.ts` 或独立入口，自包含零依赖）
  - 端点：静态文件 + `/api/sessions` + `/api/sessions/{id}/events`（薄转发壳 REST；壳不可达 → 结构化错误）
  - 就绪探测：`GET /api/sessions` 或静态文件 200
- `service.test.ts` 加服务定义测试（端口/命令/就绪探测/无盘符字面量）
- 验证：单测绿 + `service start` 冒烟（8124 静态 200 + /api/sessions 可查）

### Step 3: 文档同步

- service README 服务注册表加 brain-dashboard（8124）
- AGENTS.md 结构树：openhands-client 补 brain-dashboard 观测页资产；service 补 8124 静态托管
- 验证：`grep -rn "openhands-serve\|17892"` 相关目录零命中；spec/design 回查一致

### Step 4: 全量验证 + 审查 + 闭环

- `npm run verify`（--strict）全绿 → 双路对抗式审查 → 处置 → postmortem → 勾 checklist → 标"已完成" → 提交
