# Window-Facts 窗口事实源规格（Win32，替代会卡的 Snapshot）

> 创建日期: 2026-08-03 13:31
> 场景: computer_use 需要"窗口事实信息"（当前活跃窗口、窗口列表、位置）来指导感知与操作。Windows-MCP Snapshot 提供此信息但底层是 UIA 跨进程 COM 调用——在 VS Code（Electron）前台时**挂起 60s 超时**（源码 `desktop/service.py:129` 注释自认 "can hang when an app is not responding to WM messages"）。需要**不依赖 UIA 的确定性窗口事实源**：纯 Win32 API，毫秒级、永不挂。设计 `window-facts.md`。

## 业务场景

agent 用 computer_use 操作 GUI 时，第一步必须知道"屏幕上哪些窗口、哪个是活跃窗口、各在什么位置"（决策依据：激活哪个窗口、perceive 看什么区域）。nuphus `desktop_windows_list` 只给窗口列表（无活跃窗口），Windows-MCP `Snapshot` 给全量信息但 VS Code 场景会卡。需要 window-facts 补上**活跃窗口 + 完整窗口事实**，与 nuphus 像素级感知互补。

## 核心决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| API 层 | **纯 Win32**（`user32.dll`：EnumWindows/GetForegroundWindow/GetWindowTextW/GetWindowRect） | 不碰 UIA → 无跨进程 COM 阻塞，永不挂；源码 `get_controls_handles` 已用 EnumWindows 证明毫秒级 |
| 语言 | **Python + ctypes**（标准库，零依赖） | 项目 venv python 现成；ctypes 直调 user32 无 FFI 依赖 |
| 通道 | **独立 CLI**（built-in-cli/window-facts/，CLI Harness 标准） | agent 可调、mermaid-scan 可复用；不依赖任何 MCP server |
| 与 nuphus 分工 | window-facts 管**窗口事实**（只读）；nuphus 管**像素内容 + 操作** | 事实确定性（Win32）与内容概率性（OCR+YOLO）各司其职 |
| 与 Snapshot 关系 | **替代** Snapshot 的窗口信息角色 | Snapshot 在 VS Code 场景卡死（60s），window-facts 毫秒级替代 |

## 输入/输出契约

### `window-facts list` — 可见窗口列表

输出 JSON：
```json
{"status":"ok","data":{"windows":[
  {"hwnd":6817992,"title":"SKILL.md - mypi - Visual Studio Code","visible":true,
   "rect":{"x":-8,"y":-8,"w":2576,"h":1408},"pid":18172}
]}}
```

### `window-facts active` — 当前活跃（前台）窗口

```json
{"status":"ok","data":{"active":{"hwnd":133204,"title":"Fork: ...","rect":{"x":-8,"y":-8,"w":2576,"h":1408},"pid":4076}}}
```

无活跃窗口（如桌面焦点）时 `active: null`。

### `window-facts help --json` / `window-facts self-test`

CLI Harness 标准：help 输出命令 Schema；self-test 探活（EnumWindows 能枚举 → OK）。

## 功能范围

- **做**：只读窗口事实查询——list（全部可见窗口）+ active（活跃窗口）；Win32 实现；毫秒级
- **不做**：窗口操作（激活/点击/输入——nuphus 已有 `desktop_window_activate`/`desktop_mouse`/`desktop_input`）；UIA 语义（控件树）；截图

## 成功标准

1. `window-facts list` / `active` 在 **VS Code 前台场景**毫秒级返回（对比 Snapshot 60s 超时）
2. `active` 返回的前台窗口与 Windows 实际一致（人工核对 title）
3. `list` 含 mypi VS Code 窗口（title 含 "mypi"）+ 位置正确
4. CLI Harness 合规（help --json / JSON 输出 / self-test / ERR_XXX 错误码）
5. `npm run check` + `npm test` 通过
