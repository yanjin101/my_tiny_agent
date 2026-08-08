---
name: computer-use
description: computer_use（像素级）能力使用指南——主通道 nuphus-mcp（desktop_perceive 本地 OCR+YOLO 元素表 + hwnd 窗口/输入/鼠标）。打开 VS Code 文件用**像素级文件树点击**（模拟人操作：激活窗口→看文件树→点文件图标），不要用 code 命令（相对路径必炸）。当需要读屏幕内容、验证 mermaid 渲染、操作窗口/鼠标、用 mcp_call 做 GUI 检测时使用。
type: prompt
whenToUse: 需要 computer_use 读屏幕/验证渲染内容/操作窗口/点击文件（打开文件、预览、输入）、配合 check computer-use-hint 闭环时。
---

用户要求用 computer_use 检测/验证窗口渲染内容或操作窗口/打开文件。

---

# computer_use 使用指南（像素级：nuphus-mcp 主通道）

## 能力本质

**像素级感知**（nuphus `desktop_perceive`）：截图 → 本地 PaddleOCR（看文字）+ YOLO（看图标）→ **元素表**（`{id, kind, text, rect, confidence, source}`）。**无需多模态模型**——agent 读元素表文本即可（如 mermaid 报错 `Parse error on line N`）。**模拟"人看屏幕"逻辑**：不是读控件树（UIA），是看像素识别内容。

**agent 全自动原则**：所有操作通过 `mcp_call` 完成（nuphus 感知+操作），**用户零操作**。

## agent 操作纪律（三层原则，人类操作逻辑编排内建在 nuphus 工具层）

> 研究结论（`research/2026-08-03-1406-nuphus-operation-harness.md` + `research/2026-08-03-1427-codex-computer-use.md` 三方案对比）：nuphus 工具**已内建"人类操作逻辑编排"**——焦点管理（`ensure_active`：激活→校验→`AttachThreadInput` 强制）、人类节奏（点击 50ms/滚轮逐格 10ms/键盘 30-50ms）、跨进程互斥（automation_lock）。**agent 不需要也不应该自建操作循环**——自建编排（重复 activate、自写滚动、多余 sleep）会破坏内建编排，触发 Windows bug（实测：VS Code 抢焦点、鼠标变慢）。

**agent 侧只做三层**：

1. **意图声明**：直接用 `mcp_call` 调 nuphus 工具（`desktop_perceive`/`desktop_mouse`/`desktop_window_activate`…）——**不新建专用工具**，MCP 通道已配置（config.toml `[mcp.servers.nuphus]`），编排步骤按本 skill 闭环流程走；不手动拆底层操作
2. **结果校验**：关键操作后用 `window-facts active` 做最终确认（工具内已校验，agent 层再确认一次焦点/结果）
3. **归还前台**：操作完必须把前台还给用户窗口（nuphus `desktop_window_activate` 内建 AttachThreadInput 强制，能抢回 VS Code），`window-facts` 校验

**禁止清单**（都是实测踩过的坑）：
- ❌ 不自己 `SetForegroundWindow`（不会 AttachThreadInput 强制，被 VS Code 抢回）
- ❌ 不重复 activate（nuphus 有 verify 缓存，一次激活会话内复用）
- ❌ 不自写滚动循环（scroll 一次 `amount` 大值即可，内建逐格 10ms）
- ❌ 不加多余 sleep（内建 10-200ms 节奏足够"像人"）
- ❌ 不新建 computer_use 专用工具/封装层（直接 `mcp_call` 调 nuphus，2026-08-03 决策）

## 通道分工（重要）

| server | 定位 | 用途 |
|--------|------|------|
| **nuphus**（主） | 感知 + 操作（像素级） | `desktop_perceive`（元素表）、`desktop_window_activate`（hwnd 精确）、`desktop_mouse`（坐标点击）、`desktop_input`（hwnd 打字/热键）、`desktop_screenshot` |
| **window-facts**（事实源） | 窗口事实（只读 Win32） | `active`（前台窗口）、`list`（窗口列表）——毫秒级、永不挂 |
| **windows**（降级） | **仅快捷键** | `Shortcut`（发快捷键）；PowerShell/FileSystem（**尽量避免 code 打开文件**，见下） |
| **browser** | 浏览器自动化 | 网页场景 |

**铁律**：感知/操作一律走 nuphus（hwnd 体系 + 坐标，无 loc/label 坑、无模糊匹配）；Windows-MCP 只用快捷键。

## 窗口事实源（决策第一步：先知道"哪里有什么"）

> **window-facts**（Win32 只读，毫秒级、永不挂）——先问它，再决定操作目标：
> ```bash
> window-facts active   # 当前活跃（前台）窗口 → {hwnd, title, rect, pid}
> window-facts list     # 全部可见窗口 → [{hwnd, title, rect, pid}]
> ```
> 实现：纯 Win32（`EnumWindows`/`GetForegroundWindow`，Python ctypes，零依赖），**不碰 UIA**——Windows-MCP `Snapshot` 在 VS Code 前台会挂 60s（UIA 跨进程 COM 阻塞，源码注释自认），window-facts 毫秒级替代它。

**决策链（先事实后像素）**：
1. `window-facts active` → 当前前台窗口是谁（如 kimi 终端）
2. `desktop_window_activate {hwnd}`（nuphus）→ 精确激活目标窗口（VS Code）
3. `window-facts active` → **确认前台已切换**（事实校验）
4. `desktop_perceive`（nuphus）→ 像素内容（OCR+YOLO 元素表）

**操作后归还前台（SOP 铁律）**：computer_use 屏幕操作**完成后必须把前台切回用户工作窗口**（当前为 kimi 终端，title 特征 "Fork"）——否则用户被晾在操作窗口（VS Code）里，无法继续对话/查看执行情况。

**5 秒时间窗口（硬规则）**：**任何连续屏幕操作超过 5 秒必须停下来返回前台**（kimi 终端），然后才执行下一步操作——用户需要随时能看到你在干什么、是否卡住。超过 5 秒没归还 = 违规。

```json
// 1. window-facts list 找用户终端
window-facts list   // 找 title 含 "Fork" 或 "kimi" 的窗口，拿 hwnd
// 2. nuphus 精确激活
mcp_call({ "server": "nuphus", "tool": "desktop_window_activate", "args": { "hwnd": <终端hwnd> } })
// 3. window-facts active 校验前台已归还
window-facts active   // active.title 应为用户终端
```

## 打开 VS Code 文件：像素级文件树操作（首选）

> ⚠️ **不要用 `code <路径>` 命令打开文件**——PowerShell 的 cwd 通常不是项目根，相对路径必炸（VS Code 会打开不存在的路径显示报错，实测踩坑）。打开文件要模拟人：**激活窗口 → 看文件树 → 点文件**。

**步骤（全部 mcp_call）**：

1. **激活 VS Code 窗口**：
   ```json
   mcp_call({ "server": "nuphus", "tool": "desktop_windows_list", "args": {} })
   // 找 title 含 "Visual Studio Code" 且含目标项目名的窗口（多个 VS Code 窗口时用项目名区分，如 "mypi"）
   mcp_call({ "server": "nuphus", "tool": "desktop_window_activate", "args": { "hwnd": <hwnd> } })
   ```
   Wait 1500（等窗口聚焦/文件树渲染）

2. **看文件树找目标文件**（perceive 元素表）：
   ```json
   mcp_call({ "server": "nuphus", "tool": "desktop_perceive", "args": {} })
   // 元素表含文件树条目：text = 目录/文件名，rect = 条目位置
   ```
   - 文件树在窗口左侧（x 约 0-300 区域）。逐级找路径：`built-in-cli` → `check` → `experimental` → `computer-use` → `README.md`
   - **目录没展开**：先点文件夹条目（text = 目录名）展开，再 perceive 找下一级
   - **文件已打开**（在 tab 栏顶部）：直接点 tab 栏的文件条目更快

3. **点击目标文件图标**（打开文件）：
   ```json
   mcp_call({ "server": "nuphus", "tool": "desktop_mouse", "args": { "action": "click", "x": <rect.x + rect.w/2>, "y": <rect.y + rect.h/2> } })
   ```
   Wait 1500（编辑器加载）

4. **查看内容**：perceive → 元素表 text 即文件内容（编辑器源码 / 渲染后的预览）

**为什么点文件树而非 code 命令**：路径解析在 agent 侧不可见（PowerShell cwd 未知），相对路径必错；文件树点击是"人看屏幕"的原生逻辑，所见即所得，且能确认 VS Code 当前打开的项目/工作区。

## VS Code mermaid 渲染校验闭环（kimi -p loop，首选）

> ⚠️ **mermaid-scan CLI 已禁用**（2026-08-03，CLI 有问题待修）——**不要调用 mermaid-scan**。
>
> **首选方案：kimi -p agent loop**（2026-08-03 落地，端到端验证通过）。不要手动逐条 mcp_call——主 agent 只启动引擎，小脑（kimi -p session）按 workflow 自主执行，用户零操作。**禁止主 agent 直接跑屏幕操作**（触发 Windows 串扰 bug）。

**架构**：主 agent（观察者，不发指令）→ 引擎 adapter（HTTP 常驻 :17891，nuphus MCP 包装，感知消化 + 窗口级感知 + no_progress 阈值）→ kimi -p session（screen-operator agent，tools 白名单仅 `mcp__engine__*`）。

**执行步骤（主 agent）**：
1. 启动引擎（如未运行）：`npx tsx .mypi/temp/engine.ts http-mcp`（后台）
2. 发起任务：`npx tsx .mypi/temp/engine.ts run`（默认注入 `project_develop_docs/dev-workflows/computer-use-workflow.md`）
3. 实时看输出（后台任务日志），转达用户确认；卡住/完成 → `resume` 续跑或收尾

**关键机制**（引擎内建，小脑零判断）：
- `screen_clear_obstacles`：清全屏遮挡窗口（确定性）
- `screen_act`：API 激活 + 点击 fallback（突破 Windows 前台锁）
- `screen_perceive {target_hwnd}`：窗口级感知（只 OCR 目标窗口，不混入其他窗口文本）
- `no_progress`：连续 3 次感知相同 → 程序化放弃信号（LLM 无法绕过）
- 一步 ≤5s；子 agent 3 分钟总预算 → 超时归还前台 + blocked 汇报

**已知边界（OCR 能力）**：PaddleOCR 对 VS Code 编辑器小字号正文识别率低——子 agent 可能"看不见"编辑器内容，靠 no_progress 放弃交回主 agent，不硬试。

## capture（证据截图）

> ⚠️ **已随 mermaid-scan 禁用**（2026-08-03）——需要证据截图时：perceive 元素表找目标文本 → 元素 rect 转 region → `desktop_screenshot {region}` 手动截图。

原理：perceive 元素表（OCR 文字 + YOLO 图标，`source` 标记）按 text 匹配 → 元素 rect 转 region → `desktop_screenshot {region}` 区域截图。**定位与截图全程序化**，agent 只声明 `--text`。

## 窗口/输入/鼠标工具（nuphus hwnd 体系）

```json
mcp_call({ "server": "nuphus", "tool": "desktop_windows_list", "args": {} })
mcp_call({ "server": "nuphus", "tool": "desktop_window_activate", "args": { "hwnd": 123456 } })
mcp_call({ "server": "nuphus", "tool": "desktop_mouse", "args": { "action": "click", "x": 100, "y": 200 } })
mcp_call({ "server": "nuphus", "tool": "desktop_input", "args": { "mode": "type", "hwnd": 123456, "text": "hello", "send": "enter" } })
mcp_call({ "server": "nuphus", "tool": "desktop_input", "args": { "mode": "hotkey", "hwnd": 123456, "keys": ["ctrl", "s"] } })
mcp_call({ "server": "nuphus", "tool": "desktop_screenshot", "args": {} })
```

- 窗口操作**先 activate 再操作**（hwnd 从 windows_list 拿，精确无模糊）
- **点击用元素 rect 中心**：`x = rect.x + rect.w/2`, `y = rect.y + rect.h/2`（rect 是屏幕绝对坐标）
- desktop_input 面向 hwnd 直接发键——**无 loc/label 参数**（对比 Windows-MCP Type 的坑）

## 已知边界（先查再跑）

1. **首次 perceive 下载模型**（~14MB，hf-mirror/gitee）：8s 级延迟，失败重试或预下载到 `NUPHUS_MODELS_DIR`；`NUPHUS_MCP_NO_MODEL_DOWNLOAD=1` 跳过（CI）
2. **YOLO 已启用**（2026-08-03）：`icon_detect.onnx`（onnx-community v2.0，80.3MB）已部署 → `desktop_perceive` 返回 `yolo_available=true` + 图标元素（kind=icon）。⚠️ 模型许可证 AGPL-3.0（onnx-community 标注；OmniParser v2 原版权重为 MIT，如需干净许可需自导出）
3. **nuphus 无 shell**：命令执行走 Windows-MCP PowerShell/Shortcut（仅快捷键/系统指令；**code 打开文件避免用**，见"文件树操作"节）
4. **OCR 识别质量**：小字号/低对比度文本可能识别偏差——报错关键词按"包含"匹配，命中行原文人工核对
5. **VS Code 多窗口/多同名文件**：窗口 title 只显示 basename（多个 README.md 无法区分）——用项目名（如 "mypi"）区分窗口；文件树按相对路径逐级找，不靠 title
6. **perceive 每次调用独立识别**（概率性）：OCR 元素表每次可能有差异——匹配不到时重试 1 次（perceive 后再搜）

## 概率性语义（重要）

computer_use 检测是**概率性**的：检测出来最好，检测不出来无妨，**结果可忽略、不阻断**（对齐 check 的 info 级）。**同一方向最多 2 次**重试（尤其模型下载/快捷键/点击失败），仍不行就说明卡点交回用户决策，不反复硬试。

## 失败处理（实测记录）

1. **MCP 工具调用超时 ≠ 进程死**：先探活（非 UIA 工具如 `desktop_screen_size`）——秒回 → 重试目标调用；探活也超时 → 查残留进程
2. **模型下载失败**：网络问题（镜像源可达性）——重试或预下载；不要反复触发下载
3. **元素表无目标文本**：确认预览已打开且**滚动到目标位置**（perceive 看的是屏幕可视区，错误图在文件末尾时先 ctrl+end）；文件树找不到 → 确认目录已展开、项目正确
4. **code 命令打开失败/路径错**：不要再试 code——改用文件树点击（激活 → perceive → 点文件）

## 与 check 的关系

- `check` 的 `computer-use-hint` 检查器（默认关闭）提示"文档含渲染内容未校验，可用 computer_use 验证"——本 skill 告诉 agent 具体怎么验证（上述闭环）
- 历史方案（Windows OCR CLI / UIA 手动抓取 / code 命令打开文件）已归档或降级，不再作为首选
- 实验证据与结论：`built-in-cli/computer-use/computer_use_goal_runtime/docs/devlog.md`（开发记录）+ `built-in-cli/computer-use/computer_use_goal_runtime/docs/pitfalls.md`（踩坑）+ research `2026-08-03-1155-nuphus-mcp.md`
