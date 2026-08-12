# Instance Workflow: 37-computer-use-user-interact — computer_use 用户交互 goal 封装 + 三分屏搭屏 + stop 语义程序保障

> 创建日期: 2026-08-13 00:30
> 场景: 任务级执行依据（develop-workflow Step 0 实例化）。e2e 端到端验证实证暴露三个问题：① 大脑没搭三分屏（模板环境准备段无小脑可执行路径——鸡生蛋）；② 小脑激活不了 VS Code（screen_windows_list 白名单裁剪 → hwnd 通道缺失 → 5 小时空转结构性障碍）；③ stop_goal 只停大脑不停小脑（主 agent 无级联停止入口）。
> 关联 plan: `project_develop_docs/plans/37-computer-use-user-interact.md`

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | 🔄 进行中（写 `specs/computer-use/computer-use-user-interact.md`） |
| Design | 待办 |
| Plan | 待办 |
| Implement | 待办 |
| Review | 待办 |
| Verify | 待办 |

## 本任务判据/验收要点

1. **stop 语义程序保障**：e2e_intervene stop_goal 级联停小脑（主 agent 视角大脑+小脑一体），且停彻底（壳状态确认 paused 才返回）
2. **小脑搭屏能力**：screen_layout_windows 布局保护移除 reject + screen_screen_size 进白名单（归一化→绝对计算基准）
3. **归一化坐标**：搭屏 workflow 硬编码归一化坐标（参考原项目 640/640/1280 → 归一化），环境配置 × screen_screen_size 算绝对——用户/主 agent 只配归一化
4. **搭屏进 goal**：GOAL_INSTRUCTION_TEMPLATE 环境准备段改可执行语义（大脑 cu_run 小脑执行搭屏 workflow → perceive 确认 → 回报）
5. **computer_use_user_interact 封装层**：goal 的 computer_use 专用封装（含搭屏前置），不耦合 brain-link cu_* 通用逻辑
6. verify --strict 全绿 + 端到端复测（三分屏搭起 + 大脑闭环）

## 关键决策/上下文（拍板原话/接口签名/坑）

- **用户 4 点指示（2026-08-13）**：
  1. 小脑本身可以移动窗口，但**不做移动窗口的决策**——决策归大脑 workflow 注入；小脑 session 只为"肌肉记忆"（单工具使用复盘迭代），不涉及多工具整体分析
  2. 搭屏 = computer_use 验证本身（一屋不扫何以扫天下）——不做状态化门控（方案 2 否掉）
  3. 坐标**归一化**而非绝对——绝对坐标环境配置计算（归一化 × screen_screen_size）；分屏坐标参考原项目
  4. goal 封装层 `computer_use_user_interact`——不耦合大脑控制小脑通用业务逻辑
- **单显示器平铺**（用户拍板）：一屏三窗口各占一块（终端屏1 / 观测页屏2 / VS Code 屏3），同时可见
- **原项目方案**（参考源 = MYPI_REF `mcp_service/mcp_tools/computer-use/archive/` 的 workflow.md + engine.ts）：`screen_layout_windows {left_hwnd, mid_hwnd, right_hwnd}` 确定性三列平铺（终端 640 | 观测页 640 | VS Code 1280，win32-place：ShowWindow + SetWindowPos）；"布局由 screen_layout_windows 确定性完成，小脑零判断"；布局失效 → 重调恢复不临场判断
- **结构性障碍根因**（e2e 实证 2026-08-13）：`EXPOSED_TOOL_NAMES` 白名单裁剪 `screen_windows_list`（唯一 hwnd 来源）→ 小脑拿不到 hwnd → screen_act 空转 → OCR 猜坐标无效 → 5 小时卡窗口激活
- **stop 缺陷实证**：stop_goal 只停大脑 goal 循环，小脑独立会话（cu_run 建）继续跑；大脑 stop_goal 后壳状态仍 running（需壳 API interrupt 才转 paused）
- **布局保护现状**：approval-gate `_LAYOUT_GUARD_PATTERNS` reject `screen_window_move`/`screen_layout_windows`（"布局破坏"）——小脑可执行但决策归 workflow，reject 理由不成立
- **工具面现状**：`screen_layout_windows` 已在 EXPOSED_TOOL_NAMES（小脑可见）；`screen_screen_size`/`screen_windows_list`/`screen_window_move` 不在白名单
- 术语：搭屏归大脑 goal 流程；屏 3 不动防干扰 OCR；主 agent 观测者不碰屏幕（坑 34）

## 待确认项

- 小脑拿三窗口 hwnd 的路径：**已定**——`screen_windows_list` 暴露给小脑（用户确认"可以"），按标题匹配 USER/DASH/VSCODE
- 归一化坐标形态：**已定**——默认 1/4 1/4 1/2（原项目 640/640/1280 = 2560 屏宽），env `OH_THREE_SCREEN_NORM` 覆盖
- computer_use_user_interact 封装形态：**已定**——独立文件 `src/openhands-tools/computer-use-user-interact.ts`（用户确认位置），e2e_spawn 按 `/computer_use/i.test(goal)` 分流注入

## 执行记录

### Step 1 委托实现（2026-08-13，coder1 agent-131 + coder2 agent-132）

- coder1（openhands-tools 域）：computer-use-user-interact.ts 新建 + e2e-mcp.ts 注入分流/stop 命令链 + 模板可执行语义——e2e-mcp 22 passed + typecheck 过
- coder2（screen+client 域）：layout 归一化（screen-mcp FFI 路径）+ 白名单 13（screen-tools）+ cu_abort RUNNING→PAUSED（state-machine 零改动）+ 布局保护 -3——全模块测试绿（layout-norm 10 / screen-tools 31 / openhands-client 31 / approval-gate 27 / 消费方回归 22+6+44）+ typecheck 过
- **已知双实现差异（coder2 报）**：`src/screen-tools/layout.ts` `cmdLayoutWindows`（Python win32-place 路径，二列硬编码 1280）**未同步归一化**——http 生产路径（小脑直连 :8123）走 bridge.call 直通引擎 FFI（归一化生效）；stdio/开发路径走 dispatch→Python 二列。agent.md 纪律 10 已登记双实现需同步——Step 4 文档注明
- **computer_use 判定**：goal 文本含 `computer_use`（大小写不敏感）分流——无显式类型参数，记待办（后续可加 spawn 类型字段）
- **stop 超时边界**：状态核对轮询 20s（`STOP_CASCADE_TIMEOUT_MS`），超时如实报 `ok=false`（不谎报，可再 stop/observe）
- 主 agent 一致性检查修复：screen-mcp/src/types.ts + self-test.ts 注释残留（11→13/14）
- 主 agent README 强调状态机机制（openhands-client 状态机 = agent 工作状态抽象分类小节）
- 主 agent 处置审查项（agent-134）：plan 36→37 改名、README abort 语义修正、代码时间戳清理、双执行记录清理

### Step 3 对抗式审查（2026-08-13，agent-133 + agent-134 双维度）

- agent-133（代码/spec 对照）：**通过（0 🔴）**——spec 7 决策全落地、stop 命令链不越级、cu_abort 保守（state-machine 零改动）、工具面 13 三处一致、归一化边界、scope 合规；🟡-1 dispatch Python 双实现差异标注、🟡-2 patch 过期（复测前 service 重启）、💭-1 env 解析统一严格 3 段、💭-3 注释 11→14
- agent-134（流程/文档）：1🔴（9 文件 11 处文档批量过时）+ 4🟡 + 4💭——🔴 委托文档同步 coder（agent-135，10 文件）+ 主 agent 补 specs/modules 6 处；🟡 README abort 语义修正（新写即错）、plan 36→37 改名、双执行记录清理、时间戳清理
- 处置后重测全绿（layout-norm 10 / screen-tools 31 / openhands-client 31 / approval-gate 27 / e2e-mcp 22）+ typecheck 过 + check 25 项 0 错误
- 审查报告/postmortem 落盘 audits/（2026-08-13-computer-use-user-interact-review.md + -postmortem.md）

### Step 4 收尾（2026-08-13）

- 文档批量同步完成（agent-135：screen-tools/screen-mcp/openhands-client/openhands-tools 的 README+agent.md、AGENTS.md 结构树、terminology.md、specs/modules/openhands-tools.md）+ 主 agent 补 specs/modules/screen-tools.md + screen-mcp.md 6 处
- plan 37 验收 1-9 + checklist 全勾（验收 10 端到端复测待做）
- 端到端复测：service 重启（重新生成 approval-gate.patch.py——旧 4 条布局保护已清）→ e2e_spawn computer_use goal → 观察搭屏 + 闭环

### Step 4 端到端复测（2026-08-13，被用户叫停 + 暴露 pit84）

- 复测 1（84d38798）：大脑 ACPInitError Connection closed（kimi 连接关闭，会话初始化失败）——环境问题
- 复测 2（2f0b1641）：机制验证成功——computer_use 封装层注入 ✓ / Bash 门控 reject ✓ / typeText 人类化输入正确（http://127.0.0.1:8124 + hwnd 聚焦 + content_changed）✓ / stop 命令链 ✓ / e2e_events 观测 ✓（limit 返回开头事件——增量待补）
- **暴露 pit84（搭屏 URL 输入坑）**：① 地址栏定位不准（URL 进搜索框 → bing 搜索）；② **中文输入法吞字符**（"66问问豆包"拦截逐字符 SendInput——手动验证 OCR 无 TEST8124URL 实锤）；③ 不看输入（输入后无地址栏 region 感知确认——大脑自主摸索出此路径）
- "合同谈判270018124" = 豆包浏览器标签页标题（搜索历史）——非小脑输入内容
- 先验知识注入：computer-use-user-interact.ts 模板加"输入先验"（pit84：感知任务栏输入法 → 中文左 Shift 切英文 → 看输入）
- 大脑 agent.md 机制取证（agent-136/137）：openhands-sdk 无 agent_settings system_prompt 注入（唯一通道 = agent_context.system_message_suffix）；原项目也不注入（大脑角色 = kimi 原生 AGENTS.md 注入链 + objective 模板）；`.mypi/e2e-brain/AGENTS.md` 未接线（大脑 cwd = 项目根）
- **plan 37 收尾**（用户拍板）：验收 1-9 + 10 部分验证 → 状态已完成；沙箱门控（大脑 workspace bash）开 plan 38
