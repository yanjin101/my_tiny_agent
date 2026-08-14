# computer_use_user_interact — computer_use 用户交互 goal 封装 + 三分屏搭屏 + stop 语义程序保障

> 创建日期: 2026-08-13 00:45
> 场景: e2e 端到端验证实证暴露三个问题——① 大脑没搭三分屏（模板环境准备段"小脑 screen_* 点图标"无小脑可执行路径，鸡生蛋）；② 小脑激活不了 VS Code（`EXPOSED_TOOL_NAMES` 白名单裁剪 `screen_windows_list` → hwnd 通道缺失 → 5 小时空转结构性障碍）；③ `stop_goal` 只停大脑不停小脑（主 agent 无级联停止入口）。本轮定义 computer_use 类 goal 的完整用户交互链路：**搭屏（goal 前置）→ 执行 → stop（一体停止）**，封装为 `computer_use_user_interact` 层，与通用"大脑控制小脑"机制解耦。

## 业务场景

用户给 computer_use 类 goal（屏幕操作型），系统自主完成闭环——**连三分屏环境都是 goal 的一部分**（搭屏 = goal 必要前置，一屋不扫何以扫天下）。用户零操作、主 agent 零执行指令、大脑+小脑作为一个执行单元自主完成搭屏 → 执行 → 复盘，用户叫停时**整体停止**（程序保障，不停残留小脑）。

## 核心决策（用户拍板 + 讨论结论）

| # | 决策 | 内容 | 理由（用户原话/讨论结论） |
|---|------|------|--------------------------|
| 1 | 三分屏物理形态 | **单显示器平铺**：一屏三窗口各占一块（终端屏1 / 观测页屏2 / VS Code 屏3），**同时可见** | 用户拍板"单显示器平铺"——用户能看到执行过程的前提 |
| 2 | 搭屏归属 | **搭屏进 goal**（goal 必要前置，大脑拆原子 screen_* 步骤逐个 cu_act 下发搭屏——plan 53 Step 15 小脑确定性执行后无 cu_run workflow），不做 spawn 前主 agent 手动预置 | "这个环境前置不能做到 goal 里面吗 goal 本质上就是 computer_use 的 goal 这是必要的前置环境"——彻底的用户零操作 |
| 3 | 移窗能力 vs 决策 | 小脑**可以**移动窗口（工具开放），但**不做移动窗口决策**——决策（布局成什么样/何时布局）归大脑 workflow 注入；小脑 session 只为"肌肉记忆"（单工具使用复盘迭代，不涉及多工具整体分析） | "小脑本身可以移动窗口 但是他不做移动窗口的决策 他的状态记忆 session 只是为了肌肉记忆而保留的" |
| 4 | 归一化坐标 | 搭屏坐标 **workflow 硬编码归一化坐标**（0-1），绝对坐标 = 环境配置计算（归一化 × `screen_screen_size`）——用户/主 agent 只配归一化 | "我希望坐标是归一化坐标而不是绝对坐标 绝对坐标通过环境配置计算综合得出 用户或者主 agent 只需配置归一化坐标剩下的交给环境配置计算" |
| 5 | 布局保护 | **移除** `screen_window_move`/`screen_layout_windows`/`SetWindowPos` 的 reject（小脑可执行，决策归 workflow）——不做状态化门控；任务期不移动窗口靠 workflow 纪律（软约束） | "复杂化了 这种简单的工作大脑应该能搞定 这也是 computer_use 验证的一环"（否掉状态化门控）；"小脑本身可以移动窗口"（布局保护理由不成立） |
| 6 | stop 语义 | **大脑+小脑一体停止**（主 agent 视角是一个执行单元，通信透明）：`e2e_intervene stop_goal` 级联停小脑 + 停彻底（程序保障） | "对于主 agent 来说 大脑和小脑是一体的都是执行者 至于他们怎么通信那是透明的 但是要有程序保障 stop 语义正确性" |
| 7 | goal 封装层 | `computer_use_user_interact`——computer_use 用户交互 goal 的专用封装（含搭屏前置），不耦合"大脑控制小脑"通用业务逻辑（brain-link cu_* 机制独立） | "要不对 goal 做一层封装 叫 computer_use_user_interact 尽量不耦合大脑控制小脑这种通用业务逻辑" |

## 功能范围

### 1. stop 语义程序保障（e2e_intervene stop_goal 级联）

**现状缺陷**（e2e 实证 2026-08-13）：`stop_goal` 只停大脑官方 goal 循环，小脑（cu_run 建的独立会话）继续跑；且大脑 stop_goal 后agent-server状态仍 `running`（需agent-server API interrupt 才转 paused）。

**目标**：主 agent 一次 `stop_goal` = 整个执行单元停（程序保障，非文档提醒）：
- **命令链自上而下**：官方 goal stop + 注入「停止收尾」指令 → 大脑收尾（复盘 + finish）——**plan 53 Step 15 后小脑确定性执行不再 run，无需要停的小脑**（旧版 cu_abort/cu_cleanup 停小脑语义已随 cu_run 删除）
- **e2e-mcp 程序保障 = 状态核对**：返回前确认大脑 paused/finished（agent-server 状态核对，不等残留）——不代执行、不越级

**能力需求（已随 plan 53 Step 15 演进）**：大脑能停 running 小脑的 `cu_abort` 状态放宽已随生命周期工具删除（小脑无会话 run，无 8 态控制对象）；goal 指令模板收尾协议明确"被叫停时：复盘 → finish"。

### 2. 小脑工具面（搭屏能力）

`EXPOSED_TOOL_NAMES`（小脑可见 11 → **13 个**）：

| 工具 | 状态 | 用途 |
|------|------|------|
| `screen_windows_list` | **新增** | hwnd 事实源——小脑枚举窗口 → 按标题匹配 USER（终端）/DASH（观测页浏览器）/VSCODE → 填 layout_windows hwnd |
| `screen_screen_size` | **新增** | 归一化→绝对计算基准（环境配置 × 屏幕尺寸） |
| `screen_layout_windows` | 已有（白名单内） | 三列平铺（归一化参数扩展，见 §3） |
| 其余 10 个 | 不变 | 感知/点击/输入等 |

### 3. 归一化坐标机制（screen_layout_windows 参数扩展）

**现状**：`layoutWindows` 硬编码绝对像素 640/640/1280（三列），win32-place（SetWindowPos），工作区高度（坑 62-3）。

**目标**：归一化坐标驱动布局：
- `screen_layout_windows` 参数：`{left_hwnd, mid_hwnd, right_hwnd, norm_left?, norm_mid?}`（`norm_*` = 0-1 归一化宽度占比，可选；不传则默认按原项目比例归一化）
- 工具内部：`norm_w × screen_size().width → 绝对像素` → SetWindowPos（三列连续排布：left [0, w1]，mid [w1, w1+w2]，right [w1+w2, rest]）
- 默认归一化（参考原项目 640/640/1280 = 2560 屏宽 → **1/4, 1/4, 1/2**）；env `OH_THREE_SCREEN_NORM`（如 `"0.25,0.25,0.5"`）可配——用户/主 agent 只配归一化，绝对坐标工具内部算
- 搭屏 workflow 硬编码归一化坐标（大脑写 workflow 时引用环境配置默认值）

### 4. 搭屏 workflow（goal 前置子任务）

**GOAL_INSTRUCTION_TEMPLATE 环境准备段改可执行语义**（**plan 53 Step 15 演进：搭屏 = 大脑拆原子 screen_* 步骤逐个 cu_act 下发**——brain-link 直接调 screen-tools 执行，不经小脑 LLM；每步一个原子工具调用，判断/选参由大脑做，小脑只执行；原 cu_run 小脑执行搭屏 workflow 语义已删）：

```
大脑第一义务 = 搭屏三分屏（拆原子 screen_* 步骤逐个 cu_act 下发）：
  1. cu_act {tool: screen_windows_list} → 按标题匹配三窗口 hwnd（USER 终端 / DASH 观测页浏览器 / VSCODE）
  2. 缺失窗口 → cu_act screen_click 启动（点图标）/ 输入观测页 URL
  3. cu_act {tool: screen_layout_windows, args: 归一化三列}（默认 1/4 1/4 1/2）→ 平铺
  4. cu_act {tool: screen_perceive} 全屏 → 确认三块窗口可见（终端/观测页/VS Code）
  5. 回报「三分屏就位」→ 进入任务闭环
```

**布局失效恢复**：搭屏后如感知发现布局被破坏 → 重调 screen_layout_windows 恢复，不临场判断（原项目同款：布局由确定性工具完成，小脑零判断）。

### 5. computer_use_user_interact 封装层

**goal 注入模板拆分**（e2e-mcp.ts GOAL_INSTRUCTION_TEMPLATE 重构）：

- **通用闭环协议**（保留，大脑控制小脑机制）：start（前置知识）→ observe（cu_get_events 长轮询）→ conclude → review → iterate——大脑 cu_* 驱动小脑的通用流程
- **`computer_use_user_interact`**（新封装）：computer_use 类 goal 的专用注入封装——含**搭屏前置（§4）** + computer_use 执行语义（screen_* 屏幕操作路径 + 禁 bash 捷径），**不内联**通用闭环协议实现（引用而非复制，解耦"大脑控制小脑"通用逻辑）
- e2e_spawn 注入：computer_use 类 goal → `computer_use_user_interact` 封装（含搭屏 + 闭环引用）

**形态**：e2e-mcp.ts 内独立模板常量 `COMPUTER_USE_USER_INTERACT_TEMPLATE`（或独立模块文件），goal 注入时拼接：搭屏前置段 + 通用闭环协议引用段 + computer_use 执行纪律段。

### 6. 布局保护调整（approval-gate）

`LAYOUT_GUARD_PATTERNS`（approval-gate.ts + approval-gate.patch.py 生成源）：
- **移除**：`screen_window_move`（layout-move）/ `screen_layout_windows`（layout-arrange）/ `SetWindowPos|MoveWindow`（layout-win32）——小脑可执行，决策归 workflow（决策 5）
- **保留**：`brain-dashboard`（layout-observe，观测面板操作干扰观测仍拒）——搭屏打开观测页走浏览器（输入 URL 或点书签），不直接操作观测页内元素；若搭屏 URL 含 `brain-dashboard` 字样误伤，改为参数化（env 可关或精确匹配）

## 接口定义

### e2e_intervene（stop_goal 级联）

```
e2e_intervene {action: "stop_goal", reason?}
  → 官方 goal stop + 注入「停止收尾」指令（大脑进入收尾协议）
  → 大脑收尾：复盘 cu_save_* + finish（plan 53 Step 15 后无需要停的小脑——确定性执行不再 run）
  → 返回前核对：大脑 paused/finished（e2e-mcp 状态核对，程序保障）
```

### screen_layout_windows（归一化扩展）

```
screen_layout_windows {left_hwnd, mid_hwnd?, right_hwnd, norm_left?, norm_mid?}
  norm_* = 0-1 归一化宽度占比（默认 1/4 1/4 1/2，env OH_THREE_SCREEN_NORM 可配）
  → norm × screen_size().width → 绝对像素 → SetWindowPos 三列连续排布
```

### EXPOSED_TOOL_NAMES（小脑工具面）

```
13 个：+ screen_windows_list + screen_screen_size
（screen_act/screen_back 保留——确认/归还前台，搭屏后校验用）
```

## 测试接缝（Seam）

- **最高接缝 = 端到端复测**：e2e_spawn 给 computer_use goal → 大脑拆原子 cu_act 步骤搭屏（三分屏平铺就位）→ cu_act 下发 screen_* 执行任务 → errHits 非空——唯一验收判据
- **approval-gate 单测**：`_layout_reject` 不再拒 `screen_layout_windows`/`screen_window_move`（保留 brain-dashboard）——门控判定在此测
- **screen-mcp layoutWindows 单测**：归一化参数 → 绝对像素计算（mock getScreenSize）→ SetWindowPos 调用断言——坐标计算正确性在此测
- **e2e-mcp stop 级联单测**：mock client + 被管会话列表 → stop_goal 注入停止收尾指令 + 状态核对（大脑+小脑 paused）→ 断言 ok——stop 语义在此测；cu_abort running 中断单测（control plane 改进）
- **白名单单测**：tools/list 返回 13 个 screen_*（含 windows_list/screen_size）——工具面在此测

## 成功标准

- [ ] `e2e_intervene stop_goal` 命令链停彻底（大脑 paused/finished 才返回）——主 agent 一次 stop = 执行单元整体停
- [ ] 小脑工具面 13 个（+screen_windows_list +screen_screen_size）
- [ ] `screen_layout_windows` 归一化参数生效（默认 1/4 1/4 1/2，env 可配），绝对坐标工具内部算
- [ ] 布局保护移除窗口移动类 reject（保留 brain-dashboard）
- [ ] GOAL_INSTRUCTION_TEMPLATE 环境准备段可执行语义（搭屏 = 大脑拆原子 screen_* 步骤逐个 cu_act 下发，plan 53 Step 15）
- [ ] `computer_use_user_interact` 封装层落地（搭屏前置 + computer_use 执行语义，不内联通用闭环协议）
- [ ] verify --strict 全绿
- [ ] 端到端复测：搭屏三分屏就位 → 大脑闭环 → errHits 非空（一屋不扫何以扫天下）

## 什么不做（Out of Scope）

- 不做状态化门控（搭屏期 vs 任务期分别裁决）——用户否掉，简单工作大脑搞定
- 不暴露 `screen_window_move` 给小脑（layout_windows 已覆盖平铺需求，单窗口移动无必要）
- 不改全局 config / 不碰 kimi 用户级配置
- 不改造通用闭环协议核心（大脑控制小脑机制独立保留）
- 不做多显示器支持（单显示器平铺拍板）
