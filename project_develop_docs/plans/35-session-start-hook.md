# Plan: 35-session-start-hook — 约束 3 落地：三分屏环境准备（SessionStart hook + env.md + AGENTS 注入）

> 创建日期: 2026-08-12 15:10
> 场景: 约束 1/2 落地后（大脑挂 brain-link + 主 agent 观测工具面），约束 3（三分屏环境准备程序化）仍缺——spec 决策 5 已拍板机制（SessionStart hook + 环境文件 + AGENTS 注入），参考源 design §4.4 已定稿但未实现（env.md/hook 脚本均不存在）。本项目现状：env.md 无、hook 脚本无、e2e-mcp 的 GOAL_INSTRUCTION_TEMPLATE 三分屏段被裁剪（e2e-mcp.ts:60-85 内联模板去 computer-use 专属机制）、AGENTS.md 无环境指示节。用户拍板机制后（2026-08-08 spec 决策 5），本轮落地。
> 状态：待实施
> 关联 spec: `project_develop_docs/specs/computer-use/e2e-supervision.md`（2026-08-12 加「约束 3 落地登记」节）
> 关联 design: `project_develop_docs/designs/computer-use/e2e-supervision.md`（§4.4 已定稿——2026-08-12 加「落地补充」节）
> Blocked by: 无——可立即开工

## 变更范围

- 新增 `.mypi/goal_memory/env.md`（环境文件：用户最新指示模板——三分屏义务 + 环境准备要求 + 用户优先级占位）
- 新增 `.agents/hooks/session-start-env/handler.mjs`（SessionStart hook 脚本：workDir 项目检测 → 读 env.md → 幂等更新项目根 AGENTS.md 专属节）
- 用户级 `~/.kimi-code/config.toml` 加 `[[hooks]] event="SessionStart"`（源码取证：config.toml 只加载用户级——agent-core/src/config/path.ts:13；既有先例：Stop/PreToolUse hook 已注册本项目 test-guard；脚本 workDir 项目检测防污染其他项目）
- `src/openhands-tools/e2e-mcp.ts`：GOAL_INSTRUCTION_TEMPLATE 加回「环境准备（三分屏）」段（大脑闭环指令含环境准备义务：确认 env.md 已注入 + 三分屏就位）
- `AGENTS.md` 结构树同步（.agents/hooks/ session-start-env 登记）
- **不改动**：大脑/小脑会话语义、screen-mcp/screen-tools 布局工具、e2e-mcp 业务逻辑（只改内联模板常量）
- **不做**：不改三分屏布局工具；不做 tool-gate（工具门——spec 决策 5 已排除机械锁）

## 三分屏定义（2026-08-08 用户定，参考源 SKILL §0a）

- **屏 1**：kimi 终端（主 agent 用户控制面，用户在交互）
- **屏 2**：网页观测面（brain-dashboard 8124，显示大脑执行过程）
- **屏 3**：操作面（VS Code，小脑实际操作——**屏 3 不动防干扰 OCR**）
- **布局**：三屏可见是用户能看到执行过程的前提（人类观察需要，非技术需要）——只开窗口不摆布局 = 未完成环境准备
- **归属**：三分屏搭建是 goal 的可观测性前提，归大脑的 goal 流程（大脑写 workflow 时包含，小脑 screen_* 执行布局）——主 agent 保持观测者不碰屏幕（坑 34）

## 验收标准（必填，可验证）

- [ ] 1. `.mypi/goal_memory/env.md` 存在且含三分屏义务（三屏构成 + 布局要求 + 用户指示占位）
- [ ] 2. hook 脚本单测：读 env.md → AGENTS.md 专属节插入 / env.md 变化后节更新 / 内容相同跳过（幂等不写）
- [ ] 3. 集成验证：跑 hook 脚本（模拟 SessionStart）→ 项目根 AGENTS.md 出现「大脑环境指示」节；改 env.md 内容 → 重跑 → 节更新
- [ ] 4. AGENTS.md 节过 check（`npm run check` 无新增 error——节内容设计规避 doc-flow-diagram/doc-reference-freshness 触发项）
- [ ] 5. e2e-mcp.ts GOAL_INSTRUCTION_TEMPLATE 含「环境准备（三分屏）」段（service.test 或 openhands-tools 测试断言"三分屏"字样）
- [ ] 6. `npm run verify --strict` 全绿

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [ ] 决策变更已同步 spec（约束 3 落地登记 specs/computer-use/e2e-supervision.md）
- [ ] 对抗式审查已执行（审查报告落盘 audits/）
- [ ] postmortem 已落盘 audits/（成对）
- [ ] 文档三件套一致（spec/design/plan）
- [ ] 模块 README 同步（src/openhands-tools/README.md env/模板说明）
- [ ] AGENTS.md 结构树同步（.agents/hooks/ session-start-env 登记 + env.md 位置）

## 前置条件

- [x] spec 决策 5 已拍板（2026-08-08：SessionStart hook + 环境文件 + AGENTS 注入——"创建时注入任务开始时执行的机制 大脑重启时重新检查环境文件"）
- [x] design §4.4 已定稿（参考源同款，含源码取证：SessionStart hook 实证 / startup+resume 触发 / AGENTS.md watch 重载）
- [x] 源码取证（本轮）：config.toml 只加载用户级（agent-core/src/config/path.ts:13）；projectLocalConfig 只支持 local.toml additionalDirs（agent-core-v2）——**hook 注册走用户级 config.toml**
- [x] 用户级 config.toml 既有本项目 hook 先例（PreToolUse test-guard + Stop compliance-self-check）——SessionStart 注册同模式

## 分步执行

### Step 0: 验证 AGENTS.md 专属节 vs check（先写节模板，跑 check 看触发项）

- 动作：设计「大脑环境指示」节内容模板（三分屏义务 + 环境准备要求）→ 手动插入 AGENTS.md 跑 `npm run check` → 记录触发项（预期：doc-flow-diagram 若含流程描述、doc-reference-freshness 若含路径/诊断码引用）
- 产物：节模板定稿（规避 check 触发项）+ 落盘到 plan/design
- 验证：check 无新增 error

### Step 1: 委托 coder 实现（env.md + hook 脚本 + 用户级 config 注册 + e2e-mcp 模板 + 测试）

- 文件：新增 `.mypi/goal_memory/env.md`、`.agents/hooks/session-start-env/handler.mjs`、hook 测试；修改 `src/openhands-tools/e2e-mcp.ts`（GOAL_INSTRUCTION_TEMPLATE 加环境准备段）、用户级 `~/.kimi-code/config.toml`（加 [[hooks]] SessionStart）
- 改动：hook 脚本逻辑 = workDir 检测（env.md 存在）→ 读 env.md → 渲染 AGENTS.md 专属节 `## 大脑环境指示（hook 维护）` → 幂等更新（内容相同跳过写入，防 git 工作区脏）
- 验证：`npm test` + `npm run verify --strict`
- 回滚方式：git revert 实现 commit + config.toml 删 hook 行

### Step 2: 主 agent 验收

- 文件：git diff 审查（范围不越界——env.md/hook/e2e-mcp 模板/config.toml）
- 验证：verify --strict + 代码审查（hook 幂等/项目检测/节模板过 check）

### Step 3: 集成验证

- 动作：跑 hook 脚本（node handler.mjs，模拟 SessionStart）→ AGENTS.md 出现「大脑环境指示」节 → 改 env.md → 重跑 → 节更新 → 内容相同再跑 → 无写（幂等）
- 验证：三判据全绿（插入 / 更新 / 幂等跳过）+ `npm run check` 无新增 error

### Step 4: 对抗式审查 + postmortem

- 文件：`project_develop_docs/audits/2026-08-12-session-start-hook-review.md` + `project_develop_docs/audits/2026-08-12-session-start-hook-postmortem.md`（真实路径，禁花括号）
- 验证：checklist 全勾 → plan 状态改"已完成"
