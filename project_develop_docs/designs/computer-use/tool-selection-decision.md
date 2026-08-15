# Design: tool-selection-decision — 感知工具选型决策设计

> 创建日期: 2026-08-15 08:20
> 场景: 落地 spec `tool-selection-decision`——给大脑显式的感知工具选型引导（win API / YOLO / OCR 何时用哪个 + 组合模式）。坑 104/105 根因 = 选型决策缺失。
> 关联 spec: `project_develop_docs/specs/computer-use/tool-selection-decision.md`
> 关联 plan: `project_develop_docs/plans/61-tool-selection-decision.md`

## 设计目标

1. 大脑决策时能正确选通道：确定性几何/身份 → win API；图形定位 → YOLO；文本读取 → OCR
2. 组合运用：启动应用 = YOLO 定位 → hover → OCR 确认 → 点击（不盲点）
3. 双落点生效：goal 注入模板（spawn 即生效）+ 工具 description（cu_schema 查详情可见）

## 决策流程（mermaid）

```mermaid
flowchart TD
    A[大脑需要感知/操作屏幕] --> B{要判断什么?}
    B -->|窗口身份/布局/几何| C[win API]
    B -->|图标/图形定位| D[YOLO screen_icons]
    B -->|文本内容/tooltip/按钮字| E[OCR perceive/perceive_region]
    C --> F{动作执行前}
    E --> F
    F --> G{点击/启动应用?}
    G -->|是| H[组合模式: YOLO定位→hover→OCR确认→点击]
    G -->|否| I[直接执行 + win API 确认生效]
    H --> J[禁止盲点: 确认目标身份后才动作]
    I --> J
    C -->|确认动作生效| K[window_title 变化优先, OCR 兜底]
```

## 三通道职责边界

| 通道 | 工具 | 职责 | 确定性 | 禁用途 |
|------|------|------|--------|--------|
| win API | windows_list / window_title / layout / screen_size / act | 窗口身份、布局几何、激活、标题确认 | ✅ 像素级精确 | — |
| YOLO | screen_icons | 图标/图形元素定位（找图标在哪） | ⚠️ 视觉检测（框+置信度） | 判布局（坑 104） |
| OCR | perceive / perceive_region | 文本读取（正文/报错/tooltip/按钮字） | ⚠️ 概率性（错别字） | 判布局/几何（坑 104） |

## 模板节文本（computer-use-user-interact.ts 新增）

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

## 工具 description 选型提示（screen-mcp/src/types.ts）

| 工具 | 现状 description 结尾追加 |
|------|--------------------------|
| screen_windows_list | 「**确定性（win API）**：窗口身份/布局判定第一选择——枚举全部窗口（hwnd/title/x/y/width/height），布局/几何判断用它，不用 OCR 猜」 |
| screen_window_title | 「**确定性（win API）**：确认窗口标题/当前打开的文档——点击后确认打开的是不是目标文件，零 OCR 误差」 |
| screen_layout_windows | 「**确定性（win API）**：布局排布——三列用 mid_hwnd + norm_left/norm_mid（精确占比），用前 cu_schema 查详情」 |
| screen_icons | 「**YOLO 视觉**：图标/图形元素定位——找图标位置（如任务栏 VS Code 图标），配合 hover+OCR 确认身份；不用于判布局（OCR 概率性同源）」 |
| screen_perceive | 「**OCR 文本**：读文档正文/报错关键词/tooltip/按钮文字——读内容用；**不用于判布局/几何**（OCR 概率性）」 |
| screen_perceive_region | 「**OCR 文本**：区域聚焦读内容（小字/编辑器正文）；**不用于判布局/几何**」 |
| screen_act | 「**确定性**：激活窗口到前台（配合 win API 确认）」 |

## 实施落点

- `src/openhands-tools/computer-use-user-interact.ts`：COMPUTER_USE_USER_INTERACT_TEMPLATE 加「感知通道选型」节（置于「computer_use 执行纪律」前）
- `src/screen-mcp/src/types.ts`：7 个工具 description 末尾追加选型提示（source 单一事实源，消费层 tools/list 透传零改动）
- `src/openhands-tools/brain-link.ts`：cu_observe 描述补一句「布局/几何判断用 windows_list（确定性），勿用视觉通道猜」（可选增强，模板已覆盖主引导）
- **`.mypi/goal_memory/env.md`（大脑 profile，主 agent 改）**：追加「感知通道选型」节（spec 接口定义文本）——hook 渲染 AGENTS.md 大脑环境指示节，每次会话启动注入（常驻认知）
- 测试：brain-link.test.ts 断言模板含选型节；screen-mcp types 相关测试断言 description 含选型提示

## 风险与对策

- **大脑仍不读模板**（模板只是注入文本，大脑可能跳过）：对策 = 选型提示双写进 description（cu_schema 详情可见）+ 模板节；端到端回归验证
- **描述膨胀**（7 工具追加提示 → 索引层超 500 字符）：对策 = 提示追加在**完整 description**（cu_schema 详情层），cu_act 索引层首句不变（firstSentence 截断首句，选型提示在句中/句尾）
- **YOLO hover 依赖屏幕工具能力**（screen_click 无 hover 语义）：对策 = hover = 移动鼠标到坐标（screen_click 移动/或新增 hover 语义——本次仅描述引导，不新增工具；实际 hover 用 screen_click 移动鼠标到位 + OCR 读 tooltip）

## Red lines

1. 不改工具面枚举 / cu_* 工具集 / e2e-mcp / brain-save（只描述 + 模板）
2. 描述改在引擎（screen-mcp types.ts）单一事实源，消费层零静态镜像
3. 模板单一事实源 computer-use-user-interact.ts
4. 零新依赖；module-boundaries 通过
