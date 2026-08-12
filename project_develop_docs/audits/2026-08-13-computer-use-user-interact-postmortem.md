# Postmortem：plan 37 computer_use 用户交互封装（e2e 实证驱动的架构修正）

> 创建日期: 2026-08-13 02:35
> 场景: plan 37 完成复盘——e2e 端到端验证实证暴露三个真实缺陷（大脑没搭屏/小脑激活不了窗口/stop 只停大脑），本轮以"实证驱动架构修正"方式定稿 computer_use 用户交互链路
> 关联: `audits/2026-08-13-computer-use-user-interact-review.md`（审查报告成对）

## 过程回顾

1. **e2e 端到端验证**（goal：检测 agent-core-port.md mermaid 渲染错误）——大脑严格按闭环协议执行（start/observe/停滞判定/介入），但：① 没搭三分屏（模板环境准备段无小脑可执行路径，鸡生蛋）；② 小脑 5 小时卡在"激活 VS Code"（`EXPOSED_TOOL_NAMES` 白名单裁剪 `screen_windows_list` → hwnd 通道缺失 → screen_act 空转 → OCR 猜坐标无效）
2. **用户叫停 + 研究大脑思考过程**——从 trace 事件流还原大脑完整决策链，定位结构性障碍根因（hwnd 通道裁剪）
3. **架构讨论**（用户 4 点指示拍板）：移窗能力/决策分离、搭屏进 goal、归一化坐标、computer_use_user_interact 封装层；stop 语义改命令链（主 agent → 大脑 → 小脑自上而下）
4. **spec → design → plan → 委托实现 → 双维度对抗式审查 → 处置**——本轮全流程走完

## 根因分析

| 缺陷 | 根因 | 预防分流 |
|------|------|---------|
| 小脑 5 小时卡窗口激活 | 白名单裁剪 hwnd 来源（`screen_windows_list`）——`screen_act` 无输入空转；工具面设计只考虑"小脑执行"未考虑"小脑需要 hwnd 事实源" | 🔒 白名单加 hwnd 事实源（本轮）；设计工具面前先验证能力闭环（agent.md 纪律） |
| 大脑没搭三分屏 | 模板环境准备段写"小脑 screen_* 点图标"但无小脑可执行路径（搭屏需要 cu_run，cu_run 是闭环启动动作）——鸡生蛋 | 📖 模板环境准备段改可执行语义（搭屏 = 明确小脑 workflow 任务） |
| stop_goal 只停大脑 | e2e_intervene 只作用于大脑会话，小脑独立会话继续跑 | 🔒 stop 命令链（主 agent 只对大脑 + 状态核对程序保障）+ cu_abort 状态放宽（大脑能停 running 小脑） |
| 布局保护矛盾 | 布局保护 reject 窗口移动类，但搭屏（goal 前置）需要小脑移窗——"小脑自主乱移"担忧与"搭屏进 goal"需求冲突 | 📖 决策修正：移窗能力开放（小脑可执行），决策归 workflow（能力/决策分离） |

## 关键决策（用户拍板，plan 37 核心）

1. 小脑可以移动窗口，但不做移动决策（决策归 workflow 注入；session 只留肌肉记忆）
2. 搭屏 = computer_use 验证本身（一屋不扫何以扫天下）——不做状态化门控
3. 归一化坐标（用户只配归一化，绝对坐标环境配置计算）
4. goal 封装层 `computer_use_user_interact`（不耦合大脑控制小脑通用逻辑）
5. stop 语义 = 命令链自上而下（stop 大脑 → 大脑 stop 小脑 → 自己 stop）

## 教训

1. **e2e 实证是架构修正的最强信号**——三个缺陷都是真实闭环跑出来的（不是静态审查能发现的）；用户叫停 + trace 还原决策过程是定位根因的关键路径
2. **工具面设计要验证能力闭环**——白名单只考虑"防什么"（禁 bash/防越权）没考虑"小脑完成任务需要什么事实源"（hwnd）——导致结构性死锁
3. **stop 语义必须程序保障**——"大脑+小脑一体"不是文档描述，是命令链 + 状态核对（e2e-mcp 不越级，大脑协调，状态核对程序化）

## 预防措施落地

- 工具面 13（hwnd 事实源 + 尺寸基准）→ 🔒 check（白名单测试）
- 搭屏 workflow 可执行语义 → 📖 模板（GOAL_INSTRUCTION_TEMPLATE 环境准备段）
- stop 命令链 + cu_abort 状态放宽 → 🔒 单测（stop_goal 命令链 + abort RUNNING）
- 归一化坐标机制 → 🔒 layout-norm 测试（env/参数/边界）
- 文档批量过时 → 📖 委托文档同步 + 一致性检查（git diff 习惯）
