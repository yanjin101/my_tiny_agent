# Window-Facts 窗口事实源设计（Win32 只读查询）

> 创建日期: 2026-08-03 13:31
> 场景: Windows-MCP Snapshot（UIA）在 VS Code 前台挂起 60s，而 computer_use 第一步必须知道"哪个窗口活跃、窗口在哪"。用纯 Win32（user32.dll）做一个毫秒级、永不挂的窗口事实源，与 nuphus 像素级感知互补。spec `window-facts.md`。

## 1. 核心决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| API | user32.dll 纯 Win32 | UIA 是跨进程 COM 阻塞调用（VS Code 不响应 WM 消息 → 挂）；Win32 EnumWindows 是本地枚举，永不阻塞 |
| 语言 | Python ctypes | 零依赖（标准库）；`.mypi/mcp/venv` python 现成 |
| 只读 | 不激活/不点击/不输入 | 操作已有 nuphus；事实源只回答"哪里有什么" |
| 中文 title | `GetWindowTextW`（UTF-16） | 避免 ANSI 版乱码 |

## 2. 技术方案（ctypes 调 user32）

```
window-facts list:
  user32.EnumWindows(callback)          # 枚举所有顶层窗口（本地，不阻塞）
    └─ user32.IsWindowVisible(hwnd)     # 过滤不可见
    ├─ GetWindowTextLengthW → buffer     # 预取 title 长度（避免二次调用）
    ├─ GetWindowTextW(hwnd, buf, len)    # UTF-16 title
    ├─ GetWindowRect(hwnd, &RECT)        # 屏幕坐标 {left,top,right,bottom}
    └─ GetWindowThreadProcessId          # 进程 id

window-facts active:
  user32.GetForegroundWindow()           # 前台窗口 hwnd（无则 0 → active:null）
  → 同上属性读取
```

**关键点**：
- `EnumWindows` 是**同步本地枚举**（不跨进程请求），毫秒级、永不挂——对比 UIA `ElementFromHandle` 是跨进程 COM 请求
- 回调里 `GetWindowTextW` 对不响应窗口可能短暂阻塞（数十 ms），但这是 Win32 消息级读取，没有 UIA 的分钟级挂起；且用 `GetWindowTextLengthW` 预取长度减少往返
- `GetWindowRect` 返回**物理像素**（与 nuphus perceive 的 rect 同坐标系——屏幕物理坐标），可直接对接

## 3. 架构位置

```
computer_use 决策链：
  window-facts（Win32 事实：窗口列表+活跃+位置，毫秒级）
    → 决定"激活哪个窗口 / perceive 哪个区域"
  nuphus desktop_window_activate（hwnd 精确激活）
  nuphus desktop_perceive（像素内容：OCR+YOLO 元素表）
    → 元素 rect 直接可用（同物理像素坐标系）
```

**替代关系**：Windows-MCP `Snapshot` 的窗口信息角色 → window-facts（不依赖 UIA，VS Code 场景不卡）。nuphus 仍管感知/操作。Windows-MCP 仅剩快捷键（Shortcut）。

## 4. CLI 契约（CLI Harness 标准）

| 命令 | 输出 |
|------|------|
| `list` | `{status:"ok", data:{windows:[{hwnd,title,visible,rect:{x,y,w,h},pid}]}}` |
| `active` | `{status:"ok", data:{active:{...} or null}}` |
| `help --json` | 命令 Schema |
| `self-test` | 探活：EnumWindows 成功 → OK |

错误码：`ERR_UNKNOWN_COMMAND` / `ERR_INVALID_PARAMS` / `ERR_ENUM_FAILED`（EnumWindows 失败，几乎不会发生）。

## 5. 风险与降级

| 风险 | 降级 |
|------|------|
| title 超过 256 字符 | `GetWindowTextLengthW` 预取精确长度再分配 buffer |
| 无前台窗口（GetForegroundWindow=0） | `active:null`（合法状态，不报错） |
| 窗口坐标含 -8 负值（最大化窗口延伸到屏外） | 原样返回（nuphus rect 同规则，坐标系一致） |
| 与 nuphus rect 坐标系不一致 | 两者都读物理像素（实测核对：nuphus windows_list 与 GetWindowRect 同坐标） |

## 6. 成功标准

1. VS Code 前台时 `list`/`active` 毫秒级（<100ms，实测记录）
2. `active` 与实际前台窗口一致
3. `list` 的 mypi VS Code 窗口 rect 与 nuphus windows_list 一致（坐标系验证）
4. check + 测试全绿
