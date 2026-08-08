# computer_use 总 workflow（screen-operator 执行指引）

> 创建日期: 2026-08-03 17:50
> 场景: 0154 文档 mermaid 渲染验证的完整操作指引。由主 agent 编写，**screen-operator（kimi -p session）读取并按步执行**；每一步对应一个引擎（engine adapter）的 screen_* 工具调用，粒度 = 引擎原语。用户零操作。
> 状态: **2026-08-03 重写**——从"线性步骤清单"改为"**状态→动作决策规则**"（design §2c/§2d：反射弧 = 感知→判断→动作闭环，引擎给可决策信号，语义判断归反射弧）

## 0. 总则

- 执行者：screen-operator（kimi -p session，tools 白名单仅 `mcp__engine__*`）
- 引擎：`http://127.0.0.1:17891/mcp`（常驻，一步 ≤5s 超时）
- 目标：验证 `project_develop_docs/research/2026-08-03-0154-openhands-agent-sdk.md` 在 VS Code 预览中的 mermaid 渲染是否报错
- **核心纪律：先感知 → 再判断 → 后动作 → 再确认**。每个动作前必须基于最新感知判断，不机械执行固定步骤；每个动作后必须感知确认生效
- 关键窗口：VS Code **hwnd 460498**（title 含 "mypi - Visual Studio Code"）；kimi 终端 **hwnd 133204**（必须归还）
- 感知返回结构：`{ok, elements_count, errHits, content_changed, texts[前15], targets[前15{text,x,y,w,h}]}`——**点击用 targets 坐标（元素中心 x+w/2, y+h/2）**
- **`content_changed` 信号**：相对上次感知内容是否变化。动作后 perceive 用它判断动作是否生效：`true` = 生效（内容变了），`false` = 无效（内容没变，换动作）

```mermaid
flowchart TB
    U["用户（零操作）"]
    A["主 agent（观察者）<br/>启动 run · 看进度 · 转达"]
    S["screen-operator（kimi -p session）<br/>反射弧：感知→判断→动作→确认"]
    E["引擎 adapter（常驻 HTTP :17891）<br/>screen_* 工具 · 消化 · 变化信号 · ≤5s"]
    N["nuphus MCP（手眼）"]

    U <--> A
    A --"run / resume"--> E
    E --"spawn / 续跑"--> S
    S --"screen_* 调用"--> E
    E --"MCP 调用"--> N
    E --"归还前台 + 汇报"--> U
```

## 0b. 顶层布局约束（硬前提，先执行再谈其他）

> 布局由引擎 `screen_layout_windows` 确定性完成（win32-place 原语：恢复最小化 + SetWindowPos，坑 26/27），**子 agent 零判断**。

- 屏幕 2560×1440，垂直中线 x=1280
- 左半边 (0~1276)：kimi 终端 **hwnd 133204**（用户窗口，不操作）
- 右半边 (1284~2556)：VS Code **hwnd 460498**（目标窗口，所有操作锚点）
- **感知/滚动/点击坐标全部在右半边**：x 参考 1284~2556，y 参考 0~1432
- 布局失效（窗口被拖动/遮挡）→ 重新调 `screen_layout_windows` 恢复，不临场判断

## 1. 阶段 A：布局 + 清遮挡 + 激活 VS Code（确定性，无临场判断）

1. `screen_layout_windows {left_hwnd: 133204, right_hwnd: 460498}` → 期望 `{ok:true}`（kimi 左半、VS Code 右半）
2. `screen_clear_obstacles {target_hwnd: 460498, target_keyword: "mypi"}` → 期望 `{ok:true, obstacles_found:n}`（n≥0）
3. `screen_act {hwnd: 460498}` → 期望 `{ok:true, active:460498}`
4. `screen_perceive {target_hwnd: 460498}` → **窗口级感知**确认是 mypi VS Code 特征（文件树/编辑区/tab 栏）。若感知失败或非目标内容 → 报告 blocked（reason 说明感知内容），**不盲目继续**

## 1b. 放弃阈值（硬规则，防死循环）

- **同一动作重试 ≤2 次**：任何 screen_* 调用返回失败/超时，最多重试 2 次；仍失败 → 阶段 E（归还 + blocked 汇报）
- **no_progress 信号（引擎程序强制，最高优先级）**：`screen_perceive` 返回 `no_progress:true`（连续 3 次感知内容相同）→ **立即阶段 E**，禁止再尝试任何动作
- **content_changed:false 信号**：动作后 perceive 显示内容没变（`content_changed:false`）→ **该动作无效**，换动作（重聚焦/换坐标/换方向），不得机械重试同一动作
- **总时间预算 ≤3 分钟**：超过 3 分钟未完成 → 阶段 E

## 2. 阶段 B：确保 0154 文档已打开（状态→动作决策）

> **先感知当前状态，再决定动作**。确认"打开了哪个文件"用 `screen_window_title`（确定性，Win32 读窗口标题含 tab 文件名），不依赖 OCR（坑 24）。

**状态判断**：`screen_window_title {hwnd: 460498}` 看 title：
- **含 `0154` 或 `openhands`** → 0154 已在当前 tab → 直接阶段 C
- **不含** → 需要切换文档：
  1. `screen_perceive {target_hwnd: 460498}` 找 tab 栏/文件树里的 0154 条目（`texts`/`targets` 里找 `2026-08-03-0154` 或 `openhands-agent-sdk`）
  2. **优先点 tab**（更高，在编辑器上方）：`screen_click` 点 tab 条目坐标 → `screen_window_title` 确认
  3. tab 找不到 → 文件树逐级找：`project_develop_docs` → `research` → `2026-08-03-0154-openhands-agent-sdk.md`（每级 perceive 找坐标 → click → perceive 确认下一级可见）
  4. **确认**：`screen_window_title` 含 `0154`/`openhands` → 阶段 C；不含 → 重试 ≤2 → 阶段 E

## 3. 阶段 C：确保 markdown 预览已打开（状态→动作决策）

> **先感知判断当前是预览还是源码，再决定是否按 ctrl+shift+v**（坑 28：预览已开时再按 ctrl+shift+v 会 toggle 关掉它）。

**状态判断**：`screen_perceive {target_hwnd: 460498}` 看内容：
- **已是渲染内容**（看到标题/表格/流程图节点文本，无 ```mermaid 源码块、无 `###` 等 markdown 标记）→ 预览已开 → 直接阶段 D
- **是源码**（看到 `#`/`###` 标题语法、```mermaid 代码块、表格 `|` 语法）→ 预览未开 → 执行：`screen_hotkey {hwnd: 460498, keys: "ctrl,shift,v"}` → perceive 确认变成渲染内容；失败 → 重试 ≤2 → 阶段 E
- **不确定**（OCR 模糊）→ 重试 1 次 perceive；仍不确定 → 按"源码"处理（按 hotkey 打开预览是安全方向：源码 → 渲染）

## 4. 阶段 D：滚动扫描 mermaid 块（报错在图下方，双向 + 确认）

> ⚠️ 滚动用 `screen_scroll_page`（点击聚焦 + PageDown/PageUp），**滚动后必须跟 `screen_perceive` 确认生效**（content_changed 信号；滚动工具本身不感知——OCR 耗时超 5s 预算，design §2d）。
> ⚠️ **滚动是双向的（世界模型补偿）**：滚过头/感知内容不完整（只见下半截）→ `direction:"up"` 往回翻看完整（坑 23）。

**循环（每屏）**：
1. `screen_scroll_page {x: 1900, y: 700, hwnd: 460498, direction: "down"}` → 滚动
2. `screen_perceive {target_hwnd: 460498}` 或 `screen_perceive_region` → 检查：
   - `errHits` 非空（`Parse error`/`Expecting`/`error on line`/`Lexical`）→ **命中报错** → 记录原文 + 附近文本 → 阶段 E
   - `content_changed: false`（滚动无效）→ **换动作**：重聚焦（改 x/y 点击点）或 `direction:"up"` 回溯，重试 ≤2，仍无效 → 阶段 E
   - **疑似报错框被截断**（感知到 mermaid 图形块/错误框但只见一部分）→ `direction:"up"` 往回翻看完整 → 确认后记录 → 阶段 E
   - 无命中 → 继续向下翻页（最多 **3 次**）覆盖所有 mermaid 块
3. 3 屏无报错（含 region 聚焦 + 回溯检查）→ 结论 **"渲染正常"** → 阶段 E

## 5. 阶段 E：归还前台 + 输出结论

1. `screen_back {hwnd: 133204}` → 期望 `{ok:true, active:133204}`（确认阶段第一步，必须执行）
2. 输出 JSON：
   - 正常：`{"status":"done","result":"渲染正常","evidence":[感知关键文本]}`
   - 报错：`{"status":"done","result":"存在报错","errHits":[...],"evidence":[...]}`
   - 卡住：`{"status":"blocked","reason":"...","last_action":"...","last_perceive":"..."}`

## 6. 纪律（硬约束）

- **一步 ≤5s**：每次 screen_* 调用引擎 5s 超时；超时返回 `{ok:false,error:"timeout"}` → **不死等**，分析后决定（重试 1 次，仍失败记录并继续）
- **先感知后动作（最高纪律）**：任何动作（hotkey/click/scroll）前，必须先感知当前状态并基于状态判断动作是否必要——**禁止按固定顺序机械执行**（坑 28：不感知就按 ctrl+shift+v 把已开的预览 toggle 关掉）
- **动作后必确认**：每个关键动作后感知，看 `content_changed`/`errHits` 判断是否生效，未生效换动作
- **OCR 概率性**：感知结果每次可能不同；关键判断（如"是否 0154"）**重试 1 次确认**（两次一致才可信）
- **确认阶段**：每完成一个关键动作（打开文档/开预览/发现报错/任务完成），先 `screen_back 133204` 归还前台再汇报
- **禁止**：不自己编排复杂操作序列（引擎已内建节奏）；不重复 activate（引擎已校验）；不假设有文件工具（tools 白名单只有 screen_*）
- 用户零操作：**任何需要人工的动作都视为 workflow 缺口** → 报告 blocked 并说明缺口，等主 agent 修订 workflow

## 7. 已知边界

| 边界 | 处理 |
|------|------|
| 感知到的是其它文档（README.md 等） | 阶段 B 文件树/ tab 切换，不盲目预览 |
| 文件树目录未展开 | 先点击目录条目（两级目录 `project_develop_docs/research`） |
| OCR 把 `0154` 识别错（如 `0I54`） | 按"包含 `openhands` 或 `agent-sdk`"兜底匹配 |
| tab 栏与文件树同名的条目 | 优先点 tab（更高，在编辑器上方），坐标以 targets 为准 |
| 预览已开但按了 ctrl+shift+v（toggle 关闭） | 阶段 C 感知前置避免；若发生，perceive 发现是源码 → 再按一次恢复 |
| 滚动无效（content_changed:false） | 重聚焦/换方向/向上回溯，重试 ≤2，仍无效 → 阶段 E |
