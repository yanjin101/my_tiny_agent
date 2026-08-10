# Plan: 23-brain-subagent — 大脑 subagent 集成（MCP 工具面 + 原生 task 事件驱动）

> 创建日期: 2026-08-10 06:05
> 场景: spec/design 已定（用户拍板：大脑用 MCP 版 runSubagent（带 task_id）委派 subagent——judge 实例壳管控审批可观测 + 原生 task 事件驱动 + 两形态区别登记）。本 plan 落地：serve 异步端点 + subagent MCP server（http 长驻）+ 大脑 workflow 文档化。
> 状态：已完成（2026-08-10 委托 coder subagent 实现 + 主 agent 验收：真实端到端 serve 异步端点（start 即返 task_id → 查询 finished → judge 实例输出有证据判定，壳会话可见审批可观测）+ 对抗式审查处置 + 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/modules/brain-subagent.md`
> 关联 design: `project_develop_docs/designs/brain-subagent.md`（v1）
> Blocked by: 22-subagent-bridge（已完成——runSubagent 骨架 + serve 端点）+ 21-judge-agent（已完成——judge 实例）

## 变更范围

- 新增/修改文件：
  - `src/openhands-serve/serve.ts`（新增异步端点：`POST /api/subagent/start`（spawn + 注入任务书即返 task_id）+ `GET /api/subagent/{task_id}`（长轮询查壳状态/结果））
  - `src/openhands-serve/serve.test.ts`（异步端点测试：start 返回 task_id / GET 长轮询 finished/running/error）
  - subagent MCP server（**新增**，http 长驻 service 管理——复用本项目 http MCP 模式；工具 `subagent_start`/`subagent_status`；后端直连 openhands-client 骨架 或 调 serve 端点——实现时定）
  - subagent MCP server 测试（工具注册/help 契约/调骨架）
  - 大脑 workflow 文档（使用规范：MCP subagent_start → 后台 bash → notification → 处置——落大脑 agent.md 或 skill，plan 时定）
  - README（serve 端点 + MCP server + 两形态区别）
- **实现方式：委托 coder subagent**（agent.md 作任务书，plan 23 契约）→ 主 agent 验收（抽查 serve 异步端点/subagent-mcp + 真实端到端：start 即返 task_id → 查询 finished → judge 实例输出 + 壳会话可见）+ 审查处置（WS 泄漏 close/timeout 上限等小修复按"小修复可自改"决策表自改）
- 不改动：kimi 宿主/壳；runSubagent 骨架（两形态共享，judge 验证/监督桥 CLI 版回归不变）；大脑 profile（默认 agent 已含 Task 工具）；**不实现任何轮询/长轮询逻辑**（等信号 = kimi run bash 机制）

## 验收标准（必填，可验证）

- [x] 1. serve 异步端点：start 返回 task_id（= session_id，spawn + 注入即返）；GET 查询接口（finished 即返 output / running / error——等信号由 kimi run bash 机制承担，本项目不实现轮询逻辑）——单测 12 绿（serve 总 32 = 原 20 + 12）
- [x] 2. subagent MCP server：subagent_start/subagent_status 工具注册（help 契约）+ 直连 sessionOps——单测 12 绿
- [x] 3. 大脑 workflow：端到端验证——真实 serve 异步端点跑通（start 即返 task_id → 查询 finished → judge 实例输出有证据判定；见 Step 4）
- [x] 4. 审批可观测：judge 实例壳会话可见（925cc6ea 等壳 conversations/search 确认——生命周期/事件流壳管）
- [x] 5. judge 验证/监督桥（CLI 版）回归不变（judge 25 + serve 32 + service 11 全绿）
- [x] 6. 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环（audits 成对）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（成功标准勾选；两形态区别已登记；禁用词排查已处理）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-brain-subagent-review.md）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-brain-subagent.md（成对——先审查后复盘，勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（serve 异步端点 + subagent MCP server + 两形态区别 + 大脑委派节）
- [x] AGENTS.md 结构树 + 移植节奏同步（subagent-mcp 8127 已登记 openhands-tools 行 + service 注册）

## 前置条件

- [x] spec 已确认（用户 2026-08-10 拍板：MCP 版带 task_id + 两形态区别 + 生命周期归属）
- [x] design 已确认（v1：异步端点/MCP server/大脑 workflow）

## 分步执行

### Step 1: serve 异步端点

- 文件：`src/openhands-serve/serve.ts` + `types.ts`
- 改动：`POST /api/subagent/start`（sessionOps spawn/复用 + 注入任务书即返 `{task_id=session_id}`）+ `GET /api/subagent/{task_id}?timeout`（查询接口：查壳状态 finished → finalResponse output / running / error——等信号由 kimi run bash 机制承担，不做轮询逻辑）
- 验证：serve.test 补异步端点（mock sessionOps）

### Step 2: subagent MCP server

- 文件：`src/openhands-tools/subagent-mcp/`（新，http 长驻 service 管理——复用 screen-tools/brain-control http MCP 模式）
- 改动：subagent_start/subagent_status 工具（CLI Harness/help 契约）；后端直连 openhands-client（sessionOps + runSubagent 骨架）或调 serve 端点——实现时定
- 验证：MCP server 测试（工具注册 + 调用骨架 mock）

### Step 3: 大脑 workflow 文档

- 文件：大脑 agent.md 或 skill（使用规范：MCP subagent_start → 后台 bash → notification → 处置）
- 验证：文档合规（check）

### Step 4: 全量验证 + 端到端

- 验证：`npm run verify`（--strict）全绿
- **端到端记录（2026-08-10 实测）**：真实 serve（OPENHANDS_BASE_URL → 壳 8000）→ `POST /api/subagent/start`（任务书"检查最近提交是否含测试"）→ 200 即返 `{task_id=session_id: 925cc6ea...}` → `GET /api/subagent/{task_id}` 查询：running → finished → output（judge 实例真实执行：检查提交 341faf6 输出"无测试"+ 证据）。**审批可观测验证**：judge 实例会话在壳 conversations/search 可见（925cc6ea/278dcf2b/0bc0a765 均为壳管控会话）——生命周期/事件流壳管。subagent-mcp 冒烟（--http 启动 OK）。验证脚本一次性轮询 GET 为测试行为，非产品轮询逻辑（等信号 = kimi run bash 机制）。

### Step 5: 对抗式审查 + postmortem + 闭环

- 文件：audits/2026-08-10-brain-subagent-review.md + audits/2026-08-10-postmortem-brain-subagent.md
- 验证：plan 状态"已完成" + 验收全勾 + checklist 全勾

## 回滚方式

- `git revert` 对应提交（serve 异步端点 + MCP server + workflow 文档可整体回退）
- kimi 宿主/壳/runSubagent 骨架零改动（无回滚面）
- spec/design 已定稿（回退需用户拍板）
