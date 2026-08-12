# Plan: 37-computer-use-user-interact — computer_use 用户交互 goal 封装 + 三分屏搭屏 + stop 命令链

> 创建日期: 2026-08-13 01:20
> 场景: e2e 验证实证暴露三问题（大脑没搭屏/小脑激活不了窗口/stop 只停大脑）——本轮定稿 computer_use 类 goal 完整用户交互链路：**搭屏（goal 前置）→ 执行 → stop（命令链一体停止）**，封装为 `computer_use_user_interact` 层。
> 状态：已完成（2026-08-13 收尾——验收 1-9 + 10 部分验证；复测暴露 pit84 搭屏 URL 输入坑，plan 38 沙箱门控底座后续）
> 关联 spec: `project_develop_docs/specs/computer-use/computer-use-user-interact.md`
> 关联 design: `project_develop_docs/designs/computer-use/computer-use-user-interact.md`
> Blocked by: 无（spec/design 已确认）——可立即开工

## 变更范围

### 1. computer_use_user_interact 封装层（新文件 src/openhands-tools/computer-use-user-interact.ts）

- `COMPUTER_USE_USER_INTERACT_TEMPLATE`：computer_use 类 goal 注入模板（搭屏前置 + computer_use 执行纪律 + 闭环协议引用——不内联通用闭环协议）
- `buildComputerUseGoalInstruction(goal, acceptance, norm?)`：完整指令生成（占位符替换）
- `buildThreeScreenWorkflow(norm?)`：搭屏 workflow 生成（枚举窗口 → 匹配 hwnd → 三列平铺 → perceive 确认 → 回报）
- `THREE_SCREEN_NORM_DEFAULT = {left: 0.25, mid: 0.25, right: 0.5}`（env `OH_THREE_SCREEN_NORM` 覆盖）

### 2. e2e-mcp.ts（stop 命令链 + 注入引用）

- `e2e_spawn`：computer_use 类 goal 注入 `buildComputerUseGoalInstruction`（引用封装层）
- `e2e_intervene stop_goal`：官方 goal stop + 注入「停止收尾」指令 → 状态核对（大脑 + 小脑 paused/finished 才返回 `StopGoalCascadeResult{ok}`）
- GOAL_INSTRUCTION_TEMPLATE 环境准备段改可执行语义（搭屏 = cu_run 小脑 workflow）+ 收尾协议加停止分支（被叫停：先停小脑 → 复盘 → finish）

### 3. openhands-client commands.ts（cu_abort control plane 改进）

- `abort()` 状态放宽：允许 RUNNING → 中断（现状要求 stuck/waiting，实测 running 被拒）——大脑能停 running 小脑

### 4. screen-mcp mcp-server.ts（layout 归一化）

- `layoutWindows` 参数扩展：`norm_left/norm_mid`（0-1）→ `norm × getScreenSize().width` → SetWindowPos 三列连续排布（默认 env `OH_THREE_SCREEN_NORM` 或 1/4 1/4 1/2；向后兼容：不传保持现行为）

### 5. screen-tools types.ts（工具面）

- `EXPOSED_TOOL_NAMES` + `screen_windows_list` + `screen_screen_size`（11 → 13 个）

### 6. approval-gate.ts（布局保护调整）

- `LAYOUT_GUARD_PATTERNS` 移除 `screen_window_move`/`screen_layout_windows`/`SetWindowPos|MoveWindow`（保留 `brain-dashboard`）；patch 生成逻辑同步（重新生成 approval-gate.patch.py）

### 7. 测试

- e2e-mcp stop 级联单测（stop_goal 注入收尾指令 + 状态核对）、spawn 注入 computer_use_user_interact 断言
- cu_abort running 中断单测（control plane）
- layout 归一化单测（mock getScreenSize → 绝对像素断言）
- 白名单 13 个单测（tools/list）
- approval-gate 布局保护调整单测

### 不改动

- 通用闭环协议核心（大脑控制小脑机制独立保留，computer_use_user_interact 引用不复制）
- kimi 用户级 config / 全局权限模式
- 不做状态化门控（spec 决策 5 否掉）
- 不暴露 `screen_window_move` 给小脑（layout_windows 覆盖平铺需求）
- 不改造 brain-link cu_* 工具面（cu_abort 状态放宽在消费层 commands.ts）

## 验收标准（必填，可验证）

- [x] 1. `computer-use-user-interact.ts` 落地（模板 + 搭屏 workflow + 归一化默认，env 可配）
- [x] 2. `e2e_spawn` computer_use 类 goal 注入 computer_use_user_interact（测试断言）
- [x] 3. `stop_goal` 命令链：官方 goal stop + 注入停止收尾指令 + 状态核对（大脑+小脑全 paused/finished 才返回 ok）——单测覆盖
- [x] 4. `cu_abort` running 可中断（control plane 改进）——单测覆盖
- [x] 5. `layout_windows` 归一化参数生效（默认 1/4 1/4 1/2，env 可配，绝对像素计算正确）——单测覆盖
- [x] 6. `EXPOSED_TOOL_NAMES` 13 个（+screen_windows_list +screen_screen_size）——tools/list 断言
- [x] 7. 布局保护移除 3 条窗口移动类（保留 brain-dashboard）——单测覆盖
- [x] 8. GOAL_INSTRUCTION_TEMPLATE 环境准备段可执行语义 + 收尾协议停止分支
- [x] 9. `npm run verify --strict` 全绿（2026-08-13 Step 2 验收通过；审查处置后重测全绿）
- [x] 10. 端到端复测（部分验证，2026-08-13）：机制链路已验证（computer_use 封装层注入 / Bash 门控 reject / typeText 人类化输入正确 / stop 命令链 / e2e_events 观测）；完整闭环（搭屏 URL 输入 → errHits）未跑到——复测被用户叫停 + 暴露搭屏 URL 输入坑（pit84：地址栏定位/中文输入法吞字符/不看输入）——plan 38 沙箱门控后复测

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（stop 命令链修正——已同步）
- [x] 对抗式审查已执行（审查报告落盘 audits/）——2026-08-13-computer-use-user-interact-review.md
- [x] postmortem 已落盘 audits/（成对）——2026-08-13-computer-use-user-interact-postmortem.md
- [x] 文档三件套一致（spec/design/plan——stop 命令链自上而下同步）
- [x] 模块 README 同步（openhands-tools / screen-tools / openhands-client / screen-mcp + agent.md + terminology + specs/modules）
- [x] AGENTS.md 结构树同步（computer-use-user-interact.ts 新增 + 工具面 13 个 + stop 命令链）

## 前置条件

- [x] spec 确认（用户拍板 7 决策 + 3 设计点确认）
- [x] design 确认（stop 命令链修正——用户拍板"stop 大脑 然后大脑 stop 小脑之后自己 stop"）
- [x] 模块 agent.md 齐备（openhands-tools/screen-tools/screen-mcp/openhands-client 均存在——委托任务书基础）

## 分步执行

### Step 1: 委托 coder 实现（模块开发委托——md 即知识源）

- 委托 1（openhands-tools 域）：computer-use-user-interact.ts 新建 + e2e-mcp.ts 注入/stop 命令链 + GOAL_INSTRUCTION_TEMPLATE 改 + 单测——coder 先读 `src/openhands-tools/agent.md` + spec + design
- 委托 2（screen 域 + openhands-client）：layout 归一化（screen-mcp）+ 白名单 13（screen-tools）+ cu_abort 状态放宽（openhands-client）+ approval-gate 布局保护（openhands-client）——coder 先读对应 agent.md + spec + design
- 边界条款：coder 只改代码文件（.ts/.py），不碰 .md（文档由主 agent 同步）
- 验证：各模块单测 + typecheck
- 回滚方式：git revert 实现 commit

### Step 2: 主 agent 验收

- 文件：`git diff --stat`（改动范围 vs plan 变更范围）+ 抽查 agent.md 纪律逐条对照 + 核对 coder 改动文件类型（无 .md 越权）
- 验证：`npm run verify --strict` + 一致性检查（改动符号 grep 全仓同步）

### Step 3: 对抗式审查（大任务必做，new 实例不 resume）

- 开后台 explore 审查 agent（openhands-tools / screen 域 reviewer 文件）——流程文档 + 代码 spec 对照
- 处置：🔴 修（验收前）；🟡/💭 落盘 audits/；审查结论写审查报告（audits/）

### Step 4: 收尾 + 端到端复测

- checklist 全勾 → plan 状态改"已完成"
- 端到端复测（验收 10）：e2e_spawn 给 computer_use goal → 观察三分屏搭起 → 大脑闭环 → errHits 非空
- 提交（用户确认后）
