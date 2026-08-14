# Design: vision-memory — 大脑视觉记忆（空间认知）

> 创建日期: 2026-08-15 06:20
> 场景: spec `project_develop_docs/specs/computer-use/vision-memory.md` 的终态设计——大脑补空间认知（光标/z-order/重叠），根治"鼠标挡图标误判切换失败"。全确定性 Win32（零 OCR 零 LLM）。
> 关联 spec: `project_develop_docs/specs/computer-use/vision-memory.md`

## 目标终态

大脑经 cu_observe 可直接查 3 个空间原语：`screen_cursor_pos`（鼠标在哪）、`screen_z_order`（谁在前）、`screen_occlusion`（谁盖着谁）。切输入法场景：点击图标 → `screen_cursor_pos` 知鼠标在图标上 → 移开鼠标 → `screen_occlusion`/`screen_cursor_pos` 确认图标没被盖 → 再确认切换结果——不再误判"还是 zh"。

## 架构

```mermaid
flowchart LR
    B[大脑 cu_observe] -->|screen_cursor_pos| L[brain-link 8125]
    B -->|screen_z_order| L
    B -->|screen_occlusion| L
    L -->|tools/call 感知类| T[screen-tools 8123]
    T -->|GetCursorPos| W1[user32]
    T -->|EnumWindows z-order| W2[user32]
    T -->|rect 相交纯函数| C[重叠计算]
    W1 -->|光标坐标| B
    W2 -->|窗口层级列表| B
    C -->|覆盖窗口列表| B
```

**关键**：三个原语 = Win32 确定性查询（GetCursorPos / EnumWindows 顺序 / rect 相交），与 cu_observe 感知通道同源（同步返回，不经 hook 注入）。

## 数据流（切输入法场景，时序）

```mermaid
sequenceDiagram
    participant B as 大脑
    participant T as screen-tools 8123
    participant W as user32

    B->>T: cu_observe screen_cursor_pos（点击前）
    T->>W: GetCursorPos
    W-->>T: {x, y}
    T-->>B: 光标位置（大脑知鼠标将点哪）
    B->>T: cu_act screen_click（点输入法图标）
    B->>T: cu_observe screen_cursor_pos（点击后）
    T-->>B: {x, y}（鼠标仍在图标上——大脑意识到可能遮挡）
    B->>T: cu_act screen_click（点空白移开鼠标）
    B->>T: cu_observe screen_cursor_pos + screen_input_method
    T-->>B: 光标已移开 + 输入法真实状态（en/zh）
    B->>B: 基于空间信息正确判断切换结果
```

## 类型定义（先类型后实现）

### ffi.ts（Win32 原语）

```typescript
/** 光标位置（GetCursorPos——毫秒级确定性） */
export function getCursorPos(): { x: number; y: number } | null {
  // GetCursorPos(&POINT) → {x, y}；失败 null
}

/** 可见窗口 z-order（EnumWindows 枚举顺序 = z-order，0=最顶）——改造 enumWindows 加 z_index */
export interface WindowZInfo {
  hwnd: number;
  title: string | null;
  rect: { x: number; y: number; width: number; height: number } | null;
  z_index: number; // 0 = 最顶（EnumWindows 首个）
}
export function enumWindowsZOrder(): WindowZInfo[] {
  // EnumWindows 回调按 z-order 自上而下——记录 index
}

/** rect 相交（重叠检测纯函数——可单测） */
export function rectsOverlap(a: {x,y,width,height}, b: {x,y,width,height}): boolean {
  // 标准矩形相交：a.x < b.x+b.width && a.x+a.width > b.x && a.y < b.y+b.height && ...
}

/** 覆盖指定点的窗口（按 z-order 排序——返回覆盖它的窗口列表） */
export function coveringWindows(
  point: { x: number; y: number },
  windows: Array<{ hwnd: number; rect: {x,y,width,height}; z_index: number }>,
): Array<{ hwnd: number; z_index: number }> {
  // 过滤 rect 包含 point 的窗口，按 z_index 升序（最顶在前）
}
```

### screen 工具（+3 感知类）

```typescript
screen_cursor_pos {} → { ok, x, y }                          // GetCursorPos
screen_z_order {} → { ok, windows: WindowZInfo[], top }      // enumWindowsZOrder（只可见）
screen_occlusion {x, y, width?, height?} → { ok, covering }  // 点/区域被哪些窗口覆盖（z-order）
```

### OBSERVE_TOOL_NAMES（+3）

```typescript
OBSERVE_TOOL_NAMES = [
  "screen_perceive", "screen_perceive_region", "screen_window_title",
  "screen_windows_list", "screen_screen_size", "screen_input_method",
  "screen_cursor_pos", "screen_z_order", "screen_occlusion", // plan 58 视觉记忆
]
```

## 边界与依赖

- **依赖方向**：screen-mcp → user32（GetCursorPos/EnumWindows 已有）；screen-tools → screen-mcp（白名单 +3）；brain-link → screen-tools（cu_observe 白名单 +3）
- **只读**：视觉记忆全只读（无操作副作用）
- **零新依赖**：koffi 已装
- **兼容**：enumWindows 改造（加 z_index 字段，不影响现有调用方——新增字段向后兼容）

## 实施边界（plan 落地范围）

| 文件 | 改动 |
|------|------|
| `src/screen-mcp/src/win32/ffi.ts` | getCursorPos（GetCursorPos）+ enumWindowsZOrder（z_index）+ rectsOverlap/coveringWindows（纯函数） |
| `src/screen-mcp/src/mcp-server.ts` + `types.ts` | screen_cursor_pos / screen_z_order / screen_occlusion 工具注册 |
| `src/screen-mcp/src/win32/ffi.test.ts` | rectsOverlap/coveringWindows 纯函数测试（mock rect） |
| `src/screen-tools/types.ts` | EXPOSED_TOOL_NAMES 14→17 + OBSERVE_TOOL_NAMES +3 |
| `src/screen-tools/` 分发 | 3 工具路由 |
| `src/openhands-tools/brain-link.ts` | cu_observe 白名单自动覆盖（OBSERVE_TOOL_NAMES 扩展）——无 brain-link 代码改动（白名单在 screen-tools） |
| `src/openhands-tools/brain-link.test.ts` | cu_observe 新工具断言（如有） |
| 文档 | screen-tools/brain-link README + agent.md 同步（14→17 等） |

> 不改：操作类（click/type/hotkey 等）、cu_act、其他感知工具逻辑、e2e-mcp/brain-save。
