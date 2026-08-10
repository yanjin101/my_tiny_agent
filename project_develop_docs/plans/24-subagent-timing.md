# Plan: 24-subagent-timing — 监督纠偏演进（去超时定时轮询 + 会话复用 + 证据软约束）

> 创建日期: 2026-08-10 06:40
> 场景: 用户拍板监督机制演进：①**去掉 serve GET 超时挂起**，改**定时轮询**——"这样后续可以一个 judge judge 多个 agent 执行者 轮询多个 agent 执行者 处理完一个 agent 刚好另一个 agent 也执行了差不多了也要 judge"（多执行者场景）；②**监督者会话复用**（"监督者用的同一个实例 除非涉及并发 目前只考虑单个实例"）；③**监督者证据软约束**（"监督者有 trace 工具 他自己知道会注入哪些 你可以给监督者的 agent.md 写上软约束 注入主 agent 近期行为（trace/事件）作证据"）。命名现状接受 A（judge 混用验证裁决 + 监督纠偏，不强制拆分——用户"可以就a了"）。
> 状态：已完成（2026-08-10 委托 coder subagent 实现（agent.md 作任务书）+ 主 agent 验收（抽查 + spec/design 同步）+ 对抗式审查 2🔴+6🟡+10💭 全处置（重复 task_id 死循环修复/MCP 描述去 timeout 残留/命名现状 A 登记）+ 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/modules/subagent-bridge.md` + `project_develop_docs/specs/modules/brain-subagent.md`（超时挂起表述改定时轮询）
> 关联 design: `project_develop_docs/designs/subagent-bridge.md` + `project_develop_docs/designs/brain-subagent.md`
> Blocked by: 23-brain-subagent（已完成——异步端点 + subagent MCP server）

## 变更范围

- 新增/修改文件：
  - `src/openhands-serve/serve.ts`（**GET /api/subagent/{task_id} 去掉 timeout 有界挂起**——单次查询立即返 running/error/finished；删除 querySubagent 挂起循环 + 300s 上限/空串校验相关逻辑；timeout 参数移除）
  - `src/openhands-serve/serve.test.ts`（同步更新：单次查询测试，删挂起相关）
  - `src/openhands-serve/scripts/supervisor-bridge.sh`（**定时轮询**：循环查询（可多 task_id——一个 judge 轮询多个执行者）；**会话复用**：持久化监督者 session_id（检查模式，单实例）；输出提醒 + 重启提醒行保留；入口去重防重复 id 死循环——审查 🔴）
  - 监督任务书（serve.ts DEFAULT_SUPERVISOR_TASK）：**证据软约束**——"你有 trace 工具，检查主 agent 近期行为作证据再判定"（serve 不注入证据）
  - `src/openhands-tools/subagent-mcp/subagent-mcp.ts`（subagent_status 描述/schema 去 timeout 残留——审查 🟡）
  - 文档：spec/design（超时挂起表述 → 定时轮询；会话复用；证据软约束；命名现状 A）+ README（监督桥/委派节）
- **实现方式：委托 coder subagent**（agent.md 作任务书，plan 24 契约）→ 主 agent 验收（抽查 serve GET/桥 v2 + spec/design 同步）
- 不改动：runSubagent 骨架；judge 验证（CLI 版 verdict）；subagent MCP server 工具契约（除描述/schema 去 timeout 残留）；kimi 宿主/壳

## 验收标准（必填，可验证）

- [x] 1. serve GET /api/subagent/{task_id}：单次查询立即返（running/error/finished——无挂起，timeout 参数移除）；querySubagent 无挂起循环（serve 测试 35 绿）
- [x] 2. 监督桥 bash 定时轮询：循环查询（支持多 task_id——一个流程轮询多个执行者）；处理完一个继续下一个；入口去重防重复 id 死循环（真实复现 exit 0）
- [x] 3. 监督者会话复用：检查模式持久化 session_id（--check 参数 > env > 文件三路，单实例）；壳会话不堆积
- [x] 4. 证据软约束：监督任务书写明"你有 trace 工具，检查主 agent 近期行为作证据再判定"（serve 不注入证据）
- [x] 5. 回归：judge 验证（verdict）不变（judge 25）；subagent MCP server 契约不变（subagent-mcp 12，描述/schema 去 timeout 残留）；serve 35 全绿
- [x] 6. 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环（audits 成对）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（去超时定时轮询 + 会话复用 + 证据软约束 + **命名现状 A**（"可以就a了"）登记决策表；成功标准勾选）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-subagent-timing-review.md，2🔴+6🟡+10💭 全处置）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-subagent-timing.md（成对——先审查后复盘，勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留——去挂起/轮询/复用/证据软约束已同步 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（监督桥定时轮询 + 会话复用 + 证据软约束 + subagent-mcp 描述去 timeout）
- [x] AGENTS.md 结构树 + 移植节奏同步（如需——无新目录无需，判断留痕）

## 前置条件

- [x] spec 已确认（用户 2026-08-10 拍板：去超时定时轮询 + 会话复用 + 证据软约束 + 命名现状 A）
- [x] design 已确认（supervisor-bridge 演进：轮询 + 复用 + 证据软约束）

## 分步执行

### Step 1: serve GET 去挂起

- 文件：`src/openhands-serve/serve.ts` + types.ts + serve.test.ts
- 改动：GET /api/subagent/{task_id} 单次查询立即返（删 querySubagent 挂起循环/timeout 上限/空串校验）；timeout 参数移除或仅提示
- 验证：serve.test 更新（单次查询）

### Step 2: 监督桥 bash 定时轮询 + 会话复用

- 文件：`src/openhands-serve/scripts/supervisor-bridge.sh`
- 改动：while 循环轮询（多 task_id 参数支持）；监督者 session_id 持久化复用（第一次 spawn 记录，后续复用）；输出提醒 + 重启提醒行保留
- 验证：脚本测试（mock 端点：轮询多执行者 / 会话复用）

### Step 3: 证据软约束

- 文件：serve.ts DEFAULT_SUPERVISOR_TASK + 监督者 agent.md（若独立文件）
- 改动：任务书写"用 trace 工具检查主 agent 近期行为作证据再判定"
- 验证：文档/任务书断言

### Step 4: 全量验证

- 验证：`npm run verify`（--strict）全绿

### Step 5: 对抗式审查 + postmortem + 闭环

- 文件：audits/2026-08-10-subagent-timing-review.md + audits/2026-08-10-postmortem-subagent-timing.md
- 验证：plan 状态"已完成" + 验收全勾 + checklist 全勾（**先落盘后勾选**——plan 23 教训）

## 回滚方式

- `git revert` 对应提交（serve 简化 + 桥轮询/复用 + 任务书可整体回退）
- runSubagent 骨架/壳/kimi 零改动（无回滚面）
