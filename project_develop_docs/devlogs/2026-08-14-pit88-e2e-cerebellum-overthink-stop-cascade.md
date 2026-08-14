# 坑 88: 小脑思考量过大（搭屏确定性不足）+ stop_goal 级联断点

> 创建日期: 2026-08-14 11:05
> 场景: 端到端功能验收（e2e-function-acceptance，computer use 屏幕操作路径）——大脑自主检测 `project_develop_docs/designs/archive/cordis-host.md` 的 mermaid 语法错误（ground truth 重建：第 1 张图 graph TD / 文档第 19 行 / `CORDIS[@deepseek-ai/...` 的 `@` token，mermaid parse 已确认）。执行中被用户叫停（stop_goal），事后复盘小脑事件流发现两个结构性问题。

## 坑 A: 小脑思考量过大——搭屏（确定性环节）全压给 LLM 动态思考

### 现象

- 小脑搭屏第一步（三分屏）思考流 seq 900+ 仍未完成：从 `screen_windows_list` 返回的 26 个窗口**逐个分析**"哪个是操作面 VS Code"（屏幕上有 3 个 VS Code 窗口：config.toml-mypi / mcp.json-my_tiny_agent / publish.zh.md-deepseek-harness）
- 小脑思考流在三分屏确认前就大段围绕"目标文件"展开（"小脑实际操作面应该是操作目标文件的 VS Code"）——用任务目标反推窗口归属，观感 = "先找文件后搭屏"
- 大脑 `cu_run` 连续 3 次 ENOENT（`workflow-0.md` / `workflow-1.md` 均不存在），大脑被迫现写 workflow v1 才启动小脑——**搭屏 workflow 是大脑临场生成的，不是标准模板**

### 根因

1. **搭屏 workflow 确定性不足**：大脑现写的 v1 搭屏步骤只写"按标题匹配小脑操作面（VS Code）"，没写死 hwnd 匹配规则/归一化坐标。而 `designs/computer-use/computer-use-user-interact.md` 的 `buildThreeScreenWorkflow` 已规划标准搭屏（枚举 → 匹配 hwnd → 归一化三列平铺 → perceive 确认），但 **e2e 注入模板没有强制引用它**，大脑自由发挥
2. **确定性环节漏底座**：窗口匹配/坐标平铺是"不能出错"的环节，本该确定性工程承载（workflow 写死规则），却全压给 Agent LLM 语义判断——违反「确定性工程 × Agent 混合驱动」（能确定性的必须指出具体机制）
3. **workflow 版本语义**：`cu_save_workflow` 是版本递增（vN→vN+1），首次 spawn 应预置 v0 模板；实际 v0 不存在，大脑只能现写 v1，质量无保障

### 修复/预防（分流）

- 📖 e2e-mcp goal 注入模板必须引用 `computer_use_user_interact` 的 `buildThreeScreenWorkflow`（标准搭屏：归一化坐标 + 匹配规则写死），大脑不自写搭屏 workflow——小脑只做"照单执行 + 感知确认"，不临场推理窗口归属（登记 e2e-mcp 待办）
- 📖 workflow 首次 spawn 预置 v0 模板（brain-save 或 e2e 注入侧初始化），杜绝"现写 v1"
- 🔒 候选（待评估）：搭屏是高频标准动作，可代码化——`buildThreeScreenWorkflow` 直接进注入模板（确定性工程落点），不靠 LLM 记得

## 坑 B: stop_goal 级联断点——大脑 paused 后小脑失管

### 现象

- `e2e_intervene stop_goal` 返回 `{brain: finished, cerebellum: running, ok: false}`
- 大脑转 `paused` 后重试 stop_goal 报 `[ERR_OPENHANDS_CLIENT_COMMAND] goal stop 要求状态 ∈ [running]，当前 paused`
- 大脑收尾协议"先停小脑（cu_abort）"**未执行**（事件流无收尾动作），小脑持续 running 失管
- 最终用壳 API `POST /api/conversations/{id}/interrupt` 手动打断小脑（→ paused）才收住

### 根因

- stop_goal 的级联依赖"注入「停止收尾」指令 → 大脑自主停小脑"：但官方 goal stop 先置大脑 paused，**大脑收尾动作根本没跑**（指令注入时大脑已非 running）→ 级联断链
- stop_goal 对"大脑 paused / 小脑仍 running"的中间态无兜底，ok:false 后没有可重试路径（goal stop 要求 running 挡住了重试）

### 修复/预防（分流）

- 📖 e2e-mcp `stop_goal` 加兜底：注入停止指令后核对小脑状态——若大脑 paused 且小脑仍 running，**e2e-mcp 直接对壳会话 interrupt 小脑**（级联不依赖大脑收尾动作）；登记 e2e-mcp 待办
- 📖 测试前置：spawn 前对齐 e2e engine.state 与 brain-link 侧小脑状态残留（本次发现 brain-link `cu_status` 显示残留小脑 4f9a04de running，与 e2e engine.state idle 不同步——pit80 的坑 B 同源，两个状态源都要清）

## 关联环境事实（本次测试补记）

- `SERVICE_AGENT_SERVER_PY` / `SERVICE_AGENT_SERVER_CWD` 会话内为空 → service manager 跳过 agent-server 托管（e2e-goal-closure 前置条件曾确认，会话重启丢失）；本次手动 `service start` 补拉。agent-server 由 idle-watchdog 按阈值自动回收（plan 29/39）
- 屏幕环境：三分屏缺屏 2（brain-dashboard 观测页窗口不在），小脑 screen_windows_list 可见窗口为 kimi 终端 + 3×VS Code + 文件资源管理器等——三屏义务的"屏 2 就位"依赖观测页浏览器窗口，属人工前置，测试前需确认
