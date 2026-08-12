# Plan: 35-bash-gate-and-three-screen — 约束 3 落地：Bash 门控（per-run 注入 + approval-gate 壳回调）+ 三分屏环境准备

> 创建日期: 2026-08-12 17:10
> 场景: 约束 1/2 落地后（大脑挂 brain-link + 主 agent 观测工具面），约束 3 仍缺——**① Bash 门控**（大脑/小脑物理禁 bash，用户："大脑不应该自己决策点开左下角 vscode 图标打开吗 或许只有禁用才能彻底根除走捷径行为"）；**② 三分屏环境准备**（spec 决策 5 已拍板：SessionStart hook + 环境文件 + AGENTS 注入）。**Bash 门控终局**（2026-08-12 源码取证 + 小实验 + 集成验证）：**yolo 模式 kimi 不发 request_permission**（`yolo-mode-approve` 直接 approve，wire 铁证）；**manual 模式 kimi 产 ask + 发 request_permission + 壳回调被调**（CALLED 实证）→ approval-gate 壳回调拦截 Bash（端到端铁证：`Tool "Bash" was not run because the approval request was cancelled.`）。**同时接线死代码审查确认的孤立底座 approval-gate**（曾用名 `acp-hook`）。
> 状态：已完成（Step 3 集成验证完成——Bash 门控实证 reject 生效；**per-run 注入方案（sessionMode=default）验证成功，替代全局 manual config**；文档 + 审查完成；**2026-08-13 接线完成 + 集成验证**）
> 关联 spec: `project_develop_docs/specs/computer-use/e2e-supervision.md`（2026-08-12 更新约束 3 落地登记：Bash 门控 + 三分屏）
> 关联 design: `project_develop_docs/designs/computer-use/e2e-supervision.md`（§4.4.1 三分屏落点 + §4.4.2 Bash 门控）
> Blocked by: 无——可立即开工

## 变更范围

### Bash 门控（per-run 注入 + approval-gate 壳回调，2026-08-12 终局）

- **前提（per-run 注入）**：openhands 建大脑/小脑会话传 `sessionMode: "default"`（ACP modeId → `acpModeToToggles('default').permission = manual`）——kimi 会话走审批流产 ask（yolo 模式 `yolo-mode-approve` 直接 approve 不发 request_permission，wire 实证）。**主 agent 独立会话不传 sessionMode 保持 yolo——无需改全局 config**（2026-08-12 端到端铁证：yolo config + sessionMode=default → Bash reject）。**备选**：全局 config `default_permission_mode = "manual"`（影响主 agent，需 /yolo 覆盖）——仅当 ACP 会话无法传 sessionMode 时用。
- **approval-gate 壳回调**：agent-server 启动 wrapper exec monkey-patch `_OpenHandsACPBridge.request_permission`——三态门控（布局保护命中 → reject / Bash → reject / 白名单 screen_* → approve / 其他放行）。
- **_tool_name/_layout_reject 修复（2026-08-12 集成验证）**：壳回调收到 ACP SDK `ToolCallUpdate`（字段 `title`/`raw_input`/`tool_call_id`，无 name/tool）——初版只提取 name/tool → 空 → pass → auto-approve 放行。修复：`_tool_name` 支持 title（"Running: echo ..." 前缀）+ raw_input（command）提取；`_layout_reject` 组合 title+name+raw 判定。
- **sessionMode 传递是核心**：openhands `acp_session_mode` → `set_session_mode('default')`（acp_agent.py:2919，kimi unknown provider 时**显式传才生效**——之前未传导致 mode_id=None 跳过）→ kimi `setMode('default')` → `setPermission(manual)`

### 三分屏环境准备

- 新增 `.mypi/goal_memory/env.md`（用户最新指示模板：三分屏义务 + 环境准备要求 + 用户优先级占位）
- 新增 `.agents/hooks/session-start-env/handler.mjs`（SessionStart hook：读 env.md → 幂等更新项目根 AGENTS.md「大脑环境指示」节）
- 用户级 `~/.kimi-code/config.toml` 加 `[[hooks]] event="SessionStart"`（既有先例：PreToolUse test-guard + Stop compliance-self-check）
- `e2e-mcp.ts` GOAL_INSTRUCTION_TEMPLATE 加回「环境准备（三分屏）」段（大脑闭环第一义务：三分屏就位——**小脑 screen_* 点图标**，无 bash 捷径）

### 不改动

- 大脑/小脑会话语义、screen-mcp/screen-tools 布局工具、openhands-client 业务代码、kimi 用户级 config 的 provider/model 配置（只加 hook 节；**不改 default_permission_mode——per-run 注入方案保持全局 yolo**）

## 验收标准（必填，可验证）

- [x] 1. approval-gate 注入落地 + _tool_name 修复（ACP ToolCallUpdate title/raw_input 提取）——测试 26 项全绿
- [x] 2. **Bash 门控集成验证（核心）**：manual config + 注入 approval-gate → 建大脑会话 → 大脑调 Bash → **reject（Bash 未执行，`raw_output: "Tool "Bash" was not run because the approval request was cancelled."` 铁证）**；壳日志 `approval_gate reject: bash 工具被门控拒绝（bash-gate）`
- [x] 3. **per-run 注入验证**（2026-08-12）：yolo config + sessionMode="default" → Bash reject（端到端铁证 `Tool "Bash" was not run because the approval request was cancelled.`）——主 agent 不受影响，无需改全局 config
- [x] 4. env.md 存在且含三分屏义务；hook 脚本单测（插入/更新/幂等）；集成验证：跑 hook → AGENTS.md 出现「大脑环境指示」节
- [x] 5. e2e-mcp GOAL_INSTRUCTION_TEMPLATE 含「环境准备（三分屏）」段（测试断言"三分屏"字样）
- [x] 6. `npm run verify --strict` 全绿（2026-08-13：测试全绿 + check 25 项 0 错误 + 解耦/存储断言通过）

## per-run 接线记录（2026-08-13，plan 35 收尾）

- **接线消费方**（终局方案落生产）：`src/openhands-tools/e2e-mcp.ts` `e2e_spawn` 建大脑会话 → `goalStart({objective, sessionMode:"default"})`；`src/openhands-tools/brain-link.ts` `cu_run` 建小脑会话 → `run({... , sessionMode:"default"})`——openhands-client `run()`/`goalStart()` 已透传 `sessionMode`（commands.ts），transport `sessionNew` 已透传 `acp_session_mode`（transport-openhands.ts:103）。
- **单测**：e2e-mcp.test.ts 新增断言 `goalStart` 收到 `sessionMode="default"`（13 用例全绿）；brain-link 6 用例全绿；typecheck 通过。
- **集成验证（端到端铁证，经 MCP 工具面完整链路）**：agent-server（wrapper + approval-gate.patch.py 注入）就绪 → `e2e_spawn` 建大脑会话成功（`session_id=7b672645-...`）→ 壳日志 `Setting ACP session mode: default`（**per-run 注入生效**）→ 大脑调 Bash → 壳日志 `approval_gate reject: bash`（**门控 reject 生效**，×3）→ 清理：agent-server 进程树已杀、临时脚本已删。
- **过时注释同步**：transport-openhands.ts / types.ts 的 sessionMode 注释更新（原"acp_session_mode = yolo / 默认 yolo" → per-run 注入说明）。

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（约束 3 落地登记——Bash 门控终局 + 三分屏）
- [x] 对抗式审查已执行（审查报告落盘 `project_develop_docs/audits/2026-08-12-bash-gate-three-screen-review.md`）
- [x] postmortem 已落盘 audits/（成对——`2026-08-12-bash-gate-three-screen-postmortem.md`）
- [x] 文档三件套一致（spec/design/plan——终局方案 manual config + approval-gate 壳回调）
- [x] 模块 README 同步（openhands-tools README sessionMode/env 说明 + openhands-client README「ACP 工具门控机制」节）
- [x] AGENTS.md 结构树同步（approval-gate 接线状态更新 + manual 前提 + env.md + hook）

## 前置条件

- [x] Bash 门控机制源码取证（manual → FallbackAsk → request_permission；Bash 不在 DEFAULT_APPROVE_TOOLS；ACP session/new 无 agent 参数）
- [x] 用户拍板：门控在 agent-server 层（**初判"不依赖改 kimi config"——2026-08-12 Step 3 实证修订：manual config 是必要前提**，yolo/auto 直接 approve 不发 request_permission；改 config 属必要代价）；三分屏操作面小脑 screen_* 点图标（无 bash 捷径）
- [x] `acp-hook` 底座确认（死代码审查：定义完成注入零落地——本轮接线）

## 分步执行

### Step 0: 实测验证（已完成——2026-08-12；**初判被 Step 3 修正，见下**）

- **结论（初判）**：默认模式（default = "Manual approvals"）下 Bash 调用进入 `pending`（等待审批）→ 壳 auto-approve → 执行成功（ACPToolCallEvent pending → completed 实证）。**无需改 session_mode**——approval-gate 注入即可在 pending 时拦截（reject → cancelled 不执行）。kimi acp modeId = default/plan/auto/yolo（无 manual，default 即审批模式，源码 modes.ts）。
- **⚠️ Step 3 修正（2026-08-12 集成验证）**：Step 0 在 **yolo 模式**下实测（当时 config 是 yolo）——yolo 的 `yolo-mode-approve` 直接 approve，Bash 不产 ask（wire 铁证）。**真相**：必须 config `default_permission_mode = "manual"` kimi 才产 ask（`session/set_mode` 的 modeId 无 manual，但 config 的 permission_mode 是 manual/yolo/auto 值域）。**初判"无需改"是 yolo 模式误判，勿按 Step 0 行动**。

### Step 1: 委托 coder 实现（已完成——approval-gate + wrapper + hook + env + 模板；2026-08-12 集成验证补：_tool_name 修复）

- 文件：approval-gate.ts（门控规则扩展：Bash → reject + 白名单 approve）、agent-server wrapper（注入落地）、service-manager.ts（agent-server def 包装）、env.md、session-start-env handler、e2e-mcp 模板、测试
- **集成验证补充实现（2026-08-12）**：`_tool_name`/`_layout_reject` 支持 ACP `ToolCallUpdate`（title/raw_input 提取）——初版只提取 name/tool 导致判定 pass（集成验证发现）
- 验证：`npm test` + `npm run check` + `npm run verify --strict`
- 回滚方式：git revert 实现 commit + config.toml 删 hook 行 + default_permission_mode 恢复 yolo

### Step 2: 主 agent 验收

- 文件：git diff 审查（范围不越界——approval-gate 接线/_tool_name 修复/hook/env/模板）
- 验证：verify --strict + 代码审查（门控规则/注入点/幂等）

### Step 3: 集成验证（已完成——2026-08-12）

- 动作：manual config（default_permission_mode=manual）+ agent-server wrapper 注入 approval-gate → 建大脑会话 → 大脑调 Bash → **reject**（壳日志 `approval_gate reject: bash 工具被门控拒绝（bash-gate）`；事件 `raw_output: "Tool "Bash" was not run because the approval request was cancelled."`——Bash 未执行）；白名单 screen_* approve（单测覆盖）；跑 SessionStart hook → AGENTS.md 节
- 验证：Bash 门控实证（reject cancelled）+ 三分屏 hook 实证（节写入）+ stop 干净

### Step 4: 对抗式审查 + postmortem

- 文件：`project_develop_docs/audits/2026-08-12-bash-gate-three-screen-review.md` + `project_develop_docs/audits/2026-08-12-bash-gate-three-screen-postmortem.md`（真实路径，禁花括号）
- 验证：checklist 全勾 → plan 状态改"已完成"
