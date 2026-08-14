# vision-memory — 大脑视觉记忆（空间认知）：光标位置 / z-order / 重叠检测

> 创建日期: 2026-08-15 06:15
> 场景: plan 56 复测暴露大脑最大痛点——**无视觉记忆（空间认知）**：切输入法点击图标后，鼠标盖住图标，大脑 cu_observe 看到"还是 zh"误判切换失败（坑 99/102）。根因 = 大脑只有"感知"（OCR 文本）无"空间认知"（鼠标在哪/谁在前/谁重叠）。GitHub 找的工具（dsh-vision-toolkit/agent-vision-toolkit/iPolloWork）都依赖视觉大模型——本项目要的是**确定性 Win32 空间原语**（零 OCR 零 LLM）。

## 业务场景

大脑决策需要空间信息：① 鼠标当前位置（点击后知道鼠标盖着谁）；② 窗口 z-order（谁在前谁在后）；③ 元素/窗口重叠关系（谁盖着谁）。当前 cu_observe 只有 OCR 文本感知（无空间）——大脑无法判断"鼠标挡住了图标""对话框盖着 VS Code"。补 3 个确定性空间原语，大脑随时查（cu_observe 扩展），根治"盲确认"。

## 功能范围

### 什么要做

1. **光标位置**（`GetCursorPos`）：返回鼠标屏幕坐标 `{x, y}`——大脑知道鼠标在哪
2. **窗口 z-order**（EnumWindows 顺序，0=最顶）：返回可见窗口按层级排序 `[{hwnd, title, rect, z_index}]`——谁在前谁在后
3. **重叠检测**（rect 相交）：给定坐标/区域，返回覆盖它的窗口列表（按 z-order 排序）——谁盖着谁

### 什么不做（Out of Scope）

- **不做视觉大模型集成**（dsh/agent-vision-toolkit 方向——依赖 VLM，用户排除）
- **不做 OCR 语义纠偏**（本地字符级天花板，S10 已覆盖，LLM 后校验成本高不做）
- **不改小脑工具面操作类**（视觉记忆只读，不新增操作）
- **不引入新依赖**（纯 Win32 koffi 已有）

## 约束

- **确定性工程**：三个原语全 Win32 直调（GetCursorPos / EnumWindows / rect 相交），毫秒级零 OCR 零 LLM
- **只读**：视觉记忆是观察（cu_observe 扩展），不产生操作副作用
- **零新依赖**：koffi 已装（ffi.ts）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 痛点定性 | **大脑无视觉记忆（空间认知）**——光标/层级/重叠缺失，导致"鼠标挡图标误判切换失败" | 用户原话"现在的大脑不具有视觉记忆 这是最大的痛点…起码要知道鼠标在哪里 页面布局谁在谁前面 谁和谁重叠" | §业务场景 |
| 实现方式 | **确定性 Win32 原语**（GetCursorPos / EnumWindows z-order / rect 相交），不依赖视觉大模型 | 用户原话"我就想看看GitHub上有没有这样的工具但是我找的都是依赖视觉大模型的"——GitHub 无现成确定性方案，自研 Win32 | §功能范围 |
| 挂载 | **cu_observe 扩展**（视觉记忆 = 大脑眼睛的空间通道） | 与 cu_observe 感知通道同源（大脑直接查，同步返回） | §功能范围 + §接口定义 |
| 只读保证 | 视觉记忆只读（不新增操作） | 小脑操作职责不破（与 plan 56 边界一致） | §Out of Scope |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **主接缝 = ffi 纯函数测试**：z-order 排序（mock EnumWindows 顺序）+ 重叠检测（rect 相交纯函数）——mock 不依赖真实窗口状态
- **实机验证**：cu_observe 调 screen_cursor_pos / screen_z_order（真实 Win32）

## 接口定义

### 新增 screen 工具（cu_observe 扩展，感知类白名单 +3）

```typescript
// 光标位置（GetCursorPos——毫秒级确定性）
screen_cursor_pos {} → { ok, x, y }

// 窗口 z-order（EnumWindows 顺序——0=最顶；含 rect + 重叠信息）
screen_z_order {} → { ok, windows: [{hwnd, title, rect: {x,y,w,h}, z_index}], top: <最顶 hwnd> }

// 重叠检测（rect 相交——给定坐标/区域，返回覆盖它的窗口按 z-order）
screen_occlusion {x, y, width?, height?} → { ok, covering: [{hwnd, title, z_index, rect}] }
```

### ffi 新增

```typescript
// GetCursorPos（user32）
export function getCursorPos(): { x: number; y: number } | null

// EnumWindows 带 z-order（改造现有 enumWindows：按枚举顺序记 z_index，0=最顶）
export function enumWindowsZOrder(): Array<{hwnd, title, visible, z_index}>

// rect 相交纯函数（重叠检测核心——可单测）
export function rectsOverlap(a: Rect, b: Rect): boolean
export function coveringWindows(point: {x,y}, windows: Array<{hwnd, rect, z_index}>): Array<{hwnd, z_index}>
```

## 成功标准

- [ ] screen_cursor_pos 返回光标坐标（GetCursorPos，毫秒级）
- [ ] screen_z_order 返回窗口按层级排序（0=最顶，含 rect）
- [ ] screen_occlusion 返回覆盖指定坐标/区域的窗口（按 z-order）
- [ ] ffi 纯函数测试（rectsOverlap/coveringWindows mock 断言）；screen-mcp 单测全绿
- [ ] cu_observe 白名单 +3（cursor_pos/z_order/occlusion 感知类）
- [ ] npm run check --strict / npm test / npm run verify 全绿
- [ ] 无新依赖、无 screen-mcp import 违规

## 待办/开放问题

- （2026-08-15）z-order 与屏幕坐标的映射：EnumWindows 是桌面 z-order，与具体屏幕区域（如任务栏输入法图标）的关联——design 阶段确认
- （2026-08-15）输入法切换的最终方案（视觉记忆移开确认 vs WM_INPUTLANGCHANGEREQUEST）——视觉记忆 plan 落地后复测决定
