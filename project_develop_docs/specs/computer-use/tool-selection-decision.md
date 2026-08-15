# Spec: tool-selection-decision — 感知工具选型决策（win API / YOLO / OCR 何时用哪个）

> 创建日期: 2026-08-15 08:15
> 场景: e2e 复测（yolo-recall-computer-use）暴露**大脑工具综合运用能力缺失**——坑 104（YOLO/OCR 判布局不可靠）、坑 105（layout 只当 2col 漏三列）同源根因：大脑不知道 win API（确定性几何）/ YOLO（图标检测）/ OCR（文本读取）**什么时候该用哪个、怎么组合**。plan 55 解决了"工具描述透传"（渐进式索引+详情），但没解决"选型决策"——描述有语义，大脑不会选。

## 业务场景

大脑（被管会话）经 brain-link `cu_act/cu_observe/cu_schema` 驱动小脑执行原子 screen_* 动作。大脑决策链：**选哪个工具 → 传什么参数**。当前缺"选哪个工具"的显式引导——大脑凭任务书/经验猜，猜错 → 反复试错 → 烧 token（实证：三分屏用 YOLO/OCR 判布局误判"已搭好"、layout 只用 2col、启动 VS Code 盲点任务栏图标失败）。

## 功能范围

### 什么要做

1. **感知工具选型决策表**（核心——写入**大脑 profile（env.md → AGENTS.md 大脑环境指示节，常驻认知）** + goal 注入模板 + 工具 description）：
   - **win API**（screen_windows_list / screen_window_title / screen_layout_windows / screen_screen_size）：**窗口身份 / 布局 / 几何**——确定性 GetWindowRect，像素级精确，零 OCR 误差。**能确定性判定的场合永远优先**
   - **YOLO**（screen_icons）：**图标 / 图形元素定位**——图形非文本，OCR 读不到；YOLO 给像素框
   - **OCR**（screen_perceive / screen_perceive_region）：**文本内容 / tooltip / 按钮文字**——唯一读文本的通道
   - 决策规则：几何/身份 → win API；图形定位 → YOLO；读文本 → OCR；确认动作生效 → win API 优先（window_title 变化），OCR 兜底
2. **多通道组合模式（不盲点）**：启动未运行应用 = YOLO 定位图标 → 鼠标 hover（移动/悬停）→ OCR 读 tooltip 确认身份 → 点击。**禁止盲点**（点坐标不确认 = 点错窗口/点空气——坑 104 同源）
3. **工具 description 补"何时用"选型提示**：screen_* 工具 description 标注确定性/概率性 + 适用场景（重点：windows_list / window_title / icons / perceive / act / layout）
4. **goal 注入模板加「感知通道选型」节**：选型表 + 组合模式案例（VS Code 启动 = 用户拍板原话案例）
5. **大脑 profile 常驻**：选型决策表进 `.mypi/goal_memory/env.md`（用户级大脑环境指示 → hook 渲染 AGENTS.md「大脑环境指示」节 → 每次会话启动注入）——**通用认知常驻，不依赖 goal 模板**（用户拍板："是不是应该更新到大脑的profile里面呢"）

### 什么不做（Out of Scope）

- **不改工具面枚举**（EXPOSED_TOOL_NAMES 15 个不变）、cu_* 工具集（7 个不变）
- **不改 e2e-mcp / brain-save / brain-link 分发逻辑**（仅描述/模板增强）
- **不做感知质量提升**（OCR 错别字纠偏——独立议题）
- **不加新工具**（如 cu_tools——少工具面原则，选型引导进描述/模板即可）
- **不禁大脑内置工具**（Read/Grep 认知边界，另议）

## 约束

- **模块边界红线**：openhands-tools / screen-tools 不得 import `src/screen-mcp/`（module-boundaries check）——schema/描述数据经运行时 tools/list 获取
- **单一事实源**：引擎 `SCREEN_TOOLS`（src/screen-mcp/src/types.ts）是工具 schema 唯一权威；description 选型提示改在引擎（描述源头），消费层经 tools/list 透传
- **模板单一事实源**：computer-use-user-interact.ts 的 COMPUTER_USE_USER_INTERACT_TEMPLATE 是 goal 注入模板唯一权威
- **零新依赖**

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 问题定性 | **工具选型决策缺失**（非描述缺失——plan 55 已透传描述，但大脑不会选/不会组合） | 用户："大脑对win api yolo ocr这三个工具的综合运用能力不行 什么时候该用哪个不会用"——描述有语义，选型无引导 | §业务场景 + §功能范围 1 |
| 选型决策表 | **3 通道职责分离**：win API = 确定性几何/身份（优先）；YOLO = 图标/图形定位；OCR = 文本读取 | 用户拍板草案（实例文件 tool-selection-decision.md 决策表节）；坑 104 实证 YOLO/OCR 判布局不可靠 | §功能范围 1 + §接口定义 模板节 |
| 组合模式 | **不盲点：YOLO 定位 → hover → OCR 读 tooltip 确认 → 点击** | 用户原话："如果vscode关闭要打开的话应该是优先win api和yolo 识别意思vscode的图标 然后鼠标移动上去看看ocr文件是不是显示的是vscode"——启动应用 = 组合验证身份，不点空气 | §功能范围 2 + §接口定义 模板节 |
| 描述落点 | **引擎 description 补"何时用"提示**（改 screen-mcp/src/types.ts 源头，消费层 tools/list 透传） | 单一事实源：描述改在引擎，brain-link/screen-tools 零改动透传；对齐「消费层不维护第二份 SCREEN_TOOLS」红线 | §功能范围 3 + §约束 |
| 模板落点 | **goal 注入模板加「感知通道选型」节**（computer-use-user-interact.ts）+ **大脑 profile 常驻**（env.md → AGENTS.md 大脑环境指示节） | 用户："是不是应该更新到大脑的profile里面呢"——选型决策是通用认知，任何 goal 都适用，应常驻大脑 system prompt，不只依赖 goal 模板 | §功能范围 4/5 + §接口定义 模板节 + §接口定义 大脑 profile 节 |
| 实施路径 | **主 agent 亲自写 spec/design + 委托 coder 实现**（描述/模板改动，边界清晰） | 委托决策表：独立子模块改动有 spec 契约 → 委托 coder；主 agent 管 spec/design/验收 | §实施 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 接口定义

### 大脑 profile（env.md → AGENTS.md 大脑环境指示节——常驻认知，每次会话启动注入）

`.mypi/goal_memory/env.md` 追加（hook 渲染进 AGENTS.md「大脑环境指示」节，kimi 每次会话启动重读）：

```text
### 感知通道选型（决策用哪个工具时的通用纪律）

- win API（确定性，优先）：screen_windows_list / screen_window_title / screen_layout_windows / screen_screen_size
  —— 窗口身份/布局/几何（谁在哪、多大、重叠没、窗口标题是什么）——GetWindowRect 像素级精确，零 OCR 误差
- YOLO（screen_icons）：图标/图形元素定位（找图标在哪、确认图形存在）——图形非文本，OCR 读不到
- OCR（screen_perceive / screen_perceive_region）：文本内容（文档正文/报错关键词/按钮文字/tooltip）——唯一读文本通道
- 决策规则：几何/身份 → win API；图形定位 → YOLO；读文本 → OCR；确认动作生效 → win API 优先（window_title 变化），OCR 兜底
- 组合模式（不盲点，启动未运行应用）：YOLO 定位图标 → 鼠标 hover → OCR 读 tooltip 确认身份（是目标应用才点）→ 点击
  —— 禁止盲点：点击前必须确认目标身份（tooltip/标题/位置），点空气/点错窗口 = 浪费多步 + 可能误操作
- 布局/几何判定禁止用 YOLO/OCR 猜（概率性不可靠，坑 104）；layout 三列用 mid_hwnd + norm_left/norm_mid（精确占比，坑 105）
```

### goal 注入模板新增「感知通道选型」节（computer-use-user-interact.ts）

```text
【感知通道选型（决策时先想清楚用哪个，禁止盲猜/盲点）】
- win API（确定性，优先）：screen_windows_list / screen_window_title / screen_layout_windows / screen_screen_size
  —— 窗口身份/布局/几何（谁在哪、多大、重叠没、窗口标题是什么）——GetWindowRect 像素级精确，零 OCR 误差
- YOLO（screen_icons）：图标/图形元素定位（找图标在哪、确认图形存在）——图形非文本，OCR 读不到
- OCR（screen_perceive / screen_perceive_region）：文本内容（文档正文/报错关键词/按钮文字/tooltip）——唯一读文本通道
- 决策规则：几何/身份 → win API；图形定位 → YOLO；读文本 → OCR；确认动作生效 → win API 优先（window_title 变化），OCR 兜底
- 组合模式（不盲点，启动未运行应用）：YOLO 定位图标 → 鼠标 hover → OCR 读 tooltip 确认身份（是 VS Code 才点）→ 点击
  —— 禁止盲点：点击前必须确认目标身份（tooltip/标题/位置），点空气/点错窗口 = 浪费多步 + 可能误操作
```

### screen_* 工具 description 选型提示（screen-mcp/src/types.ts）

每工具 description 开头/结尾补「何时用」一句话（示例）：

| 工具 | 选型提示 |
|------|---------|
| screen_windows_list | 确定性（win API）：窗口身份/布局判定第一选择——枚举全部窗口（hwnd/title/x/y/width/height），布局/几何判断用它，不用 OCR 猜 |
| screen_window_title | 确定性（win API）：确认窗口标题/当前打开的文档——点击后确认打开的是不是目标文件，零 OCR 误差 |
| screen_layout_windows | 确定性（win API）：布局排布——三列用 mid_hwnd + norm_left/norm_mid（精确占比），用前 cu_schema 查详情 |
| screen_icons | YOLO 视觉：图标/图形元素定位——找图标位置（如任务栏 VS Code 图标），配合 hover+OCR 确认身份 |
| screen_perceive / perceive_region | OCR 文本：读文档正文/报错关键词/tooltip/按钮文字——**读内容**用；**不用于判布局/几何**（OCR 概率性） |
| screen_act | 确定性：激活窗口到前台（配合 win API 确认） |

## 测试接缝（Seam）

- **brain-link.test.ts**：断言 computer-use goal 模板含「感知通道选型」节（选型表 + 组合模式"不盲点"文本）
- **screen-mcp types 测试**：断言 SCREEN_TOOLS description 含选型提示（如 screen_windows_list 含"确定性"、screen_perceive 含"读内容/不用于判布局"）
- **最高接缝 = 端到端回归**（坑 104/105）：大脑搭三分屏用 screen_layout_windows 三列 + screen_windows_list 坐标确认布局（不 YOLO/OCR 猜）；启动 VS Code 用 YOLO→hover→OCR 确认

## 成功标准

- [ ] computer-use goal 模板含「感知通道选型」节（3 通道表 + 组合模式不盲点）
- [ ] screen_* 工具 description 含"何时用"选型提示（≥6 工具覆盖：windows_list/window_title/icons/perceive/perceive_region/act/layout）
- [ ] brain-link.test.ts / screen-mcp 测试断言选型内容（mock 断言，非写死）
- [ ] npm run check --strict / npm test / npm run verify 全绿
- [ ] 端到端回归：搭三分屏三列 + win API 确认布局（坑 104/105 不复现）

## 待办/开放问题

- （2026-08-15）spec 初版——待 design 细化模板节文本 + 工具描述逐条措辞
