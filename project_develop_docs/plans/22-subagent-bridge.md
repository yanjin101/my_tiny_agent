# Plan: 22-subagent-bridge — 通用 subagent 模块（监督桥）

> 创建日期: 2026-08-10 05:25
> 场景: 用户把 judge 机制泛化为通用 subagent 模块（spec/design 已定）：serve 监督端点 + 监督桥 bash（kimi 宿主 task notification 事件驱动）+ judge 骨架泛化 + CLI 说明（重启义务软约束）。首个业务 = 自律监督提醒。
> 状态：已完成（2026-08-10 委托 coder subagent 实现 + 主 agent 验收：真实端到端监督端点（监督者 kimi 会话输出有证据判定，spawn 会话）+ 对抗式审查 7🟡+3💭 全处置 + 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/modules/subagent-bridge.md`
> 关联 design: `project_develop_docs/designs/subagent-bridge.md`（v1）
> Blocked by: 21-judge-agent（已完成——judge 骨架/sessionOps 基础）+ 16-brain-dashboard（已完成——serve 端点/事件缓冲）

## 变更范围

- 新增/修改文件：
  - `src/openhands-serve/serve.ts`（新增 `POST /api/judge/check` 监督端点：spawn/resume 监督者会话 + 监督任务书 + 轮询结论 + 返回 `{reminder}`）
  - `src/openhands-serve/serve.test.ts`（监督端点测试：mock sessionOps → 有/无提醒 + session 复用 + 错误）
  - `src/openhands-client/`（judge 骨架泛化：`runSubagent` 通用调用——sessionOps 会话 + 任务书 + 轮询 + 输出解析；judge 命令/监督端点复用）
  - `src/openhands-mcp/commands/judge.ts`（改用 runSubagent 骨架——行为不变回归）
  - 监督桥 bash 脚本（`src/openhands-serve/` 或 `.agents/skills/` 下：调端点 + 输出退出 + 头部注释重启义务）
  - 文档：CLI 说明（重启义务写 run_command 描述/README）+ serve/openhands-client README
- **实现方式：委托 coder subagent**（agent.md 作任务书，plan 22 契约）→ 主 agent 验收（抽查 runSubagent/端点/桥脚本 + 真实端到端监督端点）
- 不改动：kimi 宿主（task notification 原生机制，本项目只发起 task + 消费；run_command 工具描述宿主侧不可改——重启义务落本项目 README + 脚本头部注释）；壳/被管会话；主 agent 运行形态（TUI 保持）

## 验收标准（必填，可验证）

- [x] 1. serve `/api/judge/check`：mock 会话 → 返回 `{reminder}`（有提醒文本/无提醒空）；`session` 参数复用（resume，无则 spawn）——serve.test 19 绿
- [x] 2. 监督桥 bash：mock 端点响应 → 有提醒输出+exit 0；无提醒空输出；错误输出错误信息（REMINDER/空/ERROR 前缀区分，恒 exit 0）
- [x] 3. CLI 说明：重启义务写明（serve README 监督桥节 🚨 + supervisor-bridge.sh 头部注释——宿主 run_command 描述不在本项目范围）
- [x] 4. judge 骨架泛化：judge 命令改用 runSubagent 后行为不变（judge 23 回归绿）；监督端点复用骨架
- [x] 5. 全量 `npm run verify`（--strict）全绿（judge 23 + serve 19 + openhands-client 31）+ 真实端到端监督端点（监督者会话输出有证据判定）+ 对抗式审查 + postmortem 闭环（audits 成对）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（命名 subagent-bridge 已拍板；成功标准勾选；语义边界登记）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-subagent-bridge-review.md，1🔴+10🟡+12💭 全处置）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-subagent-bridge.md（成对——先审查后复盘，勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留——runSubagent 签名/CLI 说明落点已同步 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（serve 端点 + 监督桥重启义务 + openhands-client runSubagent 骨架）
- [x] AGENTS.md 结构树 + 移植节奏同步（如需——无新目录无需，判断留痕）

## 前置条件

- [x] spec 已确认（用户 2026-08-10 拍板形态 + 命名 subagent-bridge）
- [x] design 已确认（v1：端点/桥/骨架泛化/CLI 说明）

## 分步执行

### Step 1: judge 骨架泛化（runSubagent）

- 文件：`src/openhands-client/run-subagent.ts`（新）
- 改动：`runSubagent(sessionOps, { sessionId?, task, timeoutMs?, cwd? }): Promise<{ output, sessionId }>`（sessionOps 首参依赖注入；timeoutMs 默认 300s；cwd spawn 用）——会话（复用/spawn）+ sendMessage 任务书 + 轮询 finished（idle 探测 finalResponse）+ finalResponse 输出；SubagentBridgeError 4 错误码
- 验证：judge 命令改用后回归绿（judge.test 23 全过）

### Step 2: serve 监督端点

- 文件：`src/openhands-serve/serve.ts` + types.ts
- 改动：`POST /api/judge/check`——调用 runSubagent + 监督任务书（默认内置）+ 返回 `{reminder?, judge_session}`；错误码 `ERR_SUBAGENT_BRIDGE_*`
- 验证：serve.test 补监督端点（mock sessionOps）

### Step 3: 监督桥 bash + CLI 说明

- 文件：监督桥脚本（`src/openhands-serve/scripts/supervisor-bridge.sh`，头部注释重启义务）+ serve README（监督桥节 🚨 重启义务——宿主 run_command 描述不可改，落本项目文档）
- 改动：bash 调端点 → 有提醒 `SUPERVISOR_REMINDER:` 输出/无提醒空/错误 `SUPERVISOR_ERROR:`（前缀区分，恒 exit 0——宿主 task 终止触发 notification）；SERVE_BASE_URL env 注入
- 验证：脚本 mock 端点测试（REMINDER/空/ERROR 三态）

### Step 4: 全量验证 + 真实端到端

- 验证：`npm run verify`（--strict）全绿
- **端到端记录（2026-08-10 实测）**：起真实 serve（OPENHANDS_BASE_URL → 壳 8000）→ `POST /api/judge/check`（监督任务书）→ 200，监督者 kimi 会话真实执行（检查 `.mypi/traces/`、`.mypi/overseer/`、git 记录，输出有证据的"无越界"判定文本）→ 返回 `{reminder, judge_session: 278dcf2b...}`（spawn 会话）。**语义发现**：监督者输出"无越界+证据"（非空）非严格"无则输出空"——parseReminder 会当 reminder（假阳性风险）→ 审查 🟡-1 处置（任务书结构化 REMINDER 前缀 + parseReminder 按标记解析）。

### Step 5: 对抗式审查 + postmortem + 闭环

- 文件：audits/2026-08-10-subagent-bridge-review.md + audits/2026-08-10-postmortem-subagent-bridge.md
- 验证：plan 状态"已完成" + 验收全勾 + checklist 全勾

## 回滚方式

- `git revert` 对应提交（serve 端点 + 骨架 + 桥脚本可整体回退）
- kimi 宿主/壳/主 agent 形态零改动（无回滚面）
- spec/design 已定稿（回退需用户拍板）
