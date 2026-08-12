# Plan: 35-bash-gate-and-three-screen — 约束 3 落地：Bash 门控（agent-server 层）+ 三分屏环境准备

> 创建日期: 2026-08-12 17:10
> 场景: 约束 1/2 落地后（大脑挂 brain-link + 主 agent 观测工具面），约束 3 仍缺——**① Bash 门控**（大脑/小脑物理禁 bash，用户："大脑不应该自己决策点开左下角 vscode 图标打开吗 或许只有禁用才能彻底根除走捷径行为"）；**② 三分屏环境准备**（spec 决策 5 已拍板：SessionStart hook + 环境文件 + AGENTS 注入）。**Bash 门控实证**（2026-08-12 源码取证）：ACP session/new 无 agent 参数（排除 disallowedTools 路线）；agent-server 层可行——`acp_session_mode=manual` → kimi 兜底 FallbackAsk（Bash 不在 DEFAULT_APPROVE_TOOLS）→ 发 request_permission → 壳回调门控（acp-hook：Bash reject / 白名单 approve）。**同时接线死代码审查确认的孤立底座 acp-hook**（定义完成注入零落地）。
> 状态：待实施
> 关联 spec: `project_develop_docs/specs/computer-use/e2e-supervision.md`（2026-08-12 更新约束 3 落地登记：Bash 门控 + 三分屏）
> 关联 design: `project_develop_docs/designs/computer-use/e2e-supervision.md`（§4.4.1 三分屏落点 + §4.4.2 Bash 门控）
> Blocked by: 无——可立即开工

## 变更范围

### Bash 门控（agent-server 层）

- `src/openhands-tools/brain-link.ts`：`cu_run` 建小脑会话补传 `sessionMode: "manual"`（transport-openhands.ts:103 已支持；kimi manual 兜底 FallbackAsk → 非默认工具发 request_permission）
- `src/openhands-tools/e2e-mcp.ts`：`e2e_spawn` 建大脑会话补传 `sessionMode: "manual"`
- **acp-hook 注入落地**：agent-server 启动注入 `acpHookPatchCode()` 生成的 Python monkey-patch（`ACPAgent.request_permission` 门控）——注入点 = service-manager 的 agent-server def 包装（wrapper 脚本先 exec patch 再启动模块）
- **acp-hook 门控规则**：扩展 `LAYOUT_GUARD_PATTERNS`/判定——新增「Bash → reject + 白名单 approve」（白名单 = screen_* MCP 工具；kimi 默认 approve 工具本就不 ask）；`ACP_HOOK_ENABLED` 开关保留

### 三分屏环境准备

- 新增 `.mypi/goal_memory/env.md`（用户最新指示模板：三分屏义务 + 环境准备要求 + 用户优先级占位）
- 新增 `.agents/hooks/session-start-env/handler.mjs`（SessionStart hook：读 env.md → 幂等更新项目根 AGENTS.md「大脑环境指示」节）
- 用户级 `~/.kimi-code/config.toml` 加 `[[hooks]] event="SessionStart"`（既有先例：PreToolUse test-guard + Stop compliance-self-check）
- `e2e-mcp.ts` GOAL_INSTRUCTION_TEMPLATE 加回「环境准备（三分屏）」段（大脑闭环第一义务：三分屏就位——**小脑 screen_* 点图标**，无 bash 捷径）

### 不改动

- 大脑/小脑会话语义、screen-mcp/screen-tools 布局工具、openhands-client 业务代码、kimi 用户级 config 的 provider/model 配置（只加 hook 节）

## 验收标准（必填，可验证）

- [ ] 1. brain-link `cu_run` / e2e-mcp `e2e_spawn` 传 `sessionMode: "manual"`（测试断言 + 集成验证：壳侧会话 `acp_session_mode` = manual）
- [ ] 2. acp-hook 注入落地：agent-server 启动 wrapper 存在且 exec patch（测试：wrapper 生成/调用 acpHookPatchCode）
- [ ] 3. **Bash 门控集成验证（核心）**：起 agent-server（wrapper 注入）→ 建 manual 会话 → 调 Bash → 壳收到 request_permission → 门控 reject（Bash 未执行）；白名单工具 approve（可执行）
- [ ] 4. env.md 存在且含三分屏义务；hook 脚本单测（插入/更新/幂等）；集成验证：跑 hook → AGENTS.md 出现「大脑环境指示」节
- [ ] 5. e2e-mcp GOAL_INSTRUCTION_TEMPLATE 含「环境准备（三分屏）」段（测试断言"三分屏"字样）
- [ ] 6. `npm run verify --strict` 全绿

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [ ] 决策变更已同步 spec（约束 3 落地登记——Bash 门控 + 三分屏）
- [ ] 对抗式审查已执行（审查报告落盘 audits/）
- [ ] postmortem 已落盘 audits/（成对）
- [ ] 文档三件套一致（spec/design/plan）
- [ ] 模块 README 同步（openhands-tools README sessionMode/env 说明）
- [ ] AGENTS.md 结构树同步（acp-hook 接线状态更新 + env.md + hook）

## 前置条件

- [x] Bash 门控机制源码取证（manual → FallbackAsk → request_permission；Bash 不在 DEFAULT_APPROVE_TOOLS；ACP session/new 无 agent 参数）
- [x] 用户拍板：门控在 agent-server 层（不依赖改 kimi config）；三分屏操作面小脑 screen_* 点图标（无 bash 捷径）
- [x] acp-hook 底座确认（死代码审查：定义完成注入零落地——本轮接线）

## 分步执行

### Step 0: 实测验证（Bash 门控关键路径实证——先证后建）

- 动作：起 agent-server → 建 manual 会话 → 调 Bash → 观察壳 request_permission 事件 + 响应（先手工确认 kimi manual 确实发审批请求）
- 产物：实测结论（kimi manual → Bash ask 行为确认）落盘 plan/devlog
- 验证：Bash 门控链路（manual → ask → 壳审批）真实可走

### Step 1: 委托 coder 实现

- 文件：brain-link.ts / e2e-mcp.ts（sessionMode manual）、acp-hook.ts（门控规则扩展）、agent-server wrapper（注入落地）、service-manager.ts（agent-server def 包装）、env.md、session-start-env handler、e2e-mcp 模板、测试
- 验证：`npm test` + `npm run check` + `npm run verify --strict`
- 回滚方式：git revert 实现 commit + config.toml 删 hook 行

### Step 2: 主 agent 验收

- 文件：git diff 审查（范围不越界——sessionMode/acp-hook 接线/hook/env/模板）
- 验证：verify --strict + 代码审查（门控规则/注入点/幂等）

### Step 3: 集成验证

- 动作：service start（agent-server wrapper 注入）→ 建 manual 会话 → Bash 触发审批 → 壳 reject（Bash 未执行）→ 白名单 approve；跑 SessionStart hook → AGENTS.md 节
- 验证：Bash 门控实证（reject）+ 三分屏 hook 实证（节写入）+ stop 干净

### Step 4: 对抗式审查 + postmortem

- 文件：`project_develop_docs/audits/2026-08-12-bash-gate-three-screen-review.md` + `project_develop_docs/audits/2026-08-12-bash-gate-three-screen-postmortem.md`（真实路径，禁花括号）
- 验证：checklist 全勾 → plan 状态改"已完成"
