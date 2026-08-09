# window-facts — Win32 窗口事实源 CLI

> 创建日期: 2026-08-03
> 场景: computer_use 决策第一步需要"哪个窗口活跃、窗口在哪"。Windows-MCP Snapshot（UIA）在 VS Code 前台挂起 60s（源码 `desktop/service.py:129` 注释自认 "can hang when an app is not responding to WM messages"）；nuphus `desktop_windows_list` 无活跃窗口。window-facts 用纯 Win32（user32.dll）提供毫秒级、永不挂的窗口事实。spec/design/plan 见 `project_develop_docs/{specs/modules,designs,plans}/window-facts.md`。

## 用法

```bash
window-facts help --json
window-facts list      # 全部可见窗口（title 非空）
window-facts active    # 当前活跃（前台）窗口
window-facts self-test # 探活
```

## 输出（JSON）

```json
{"status":"ok","data":{"windows":[
  {"hwnd":6817992,"title":"README.md - mypi - Visual Studio Code","visible":true,
   "rect":{"x":672,"y":320,"w":1216,"h":808},"pid":18172}
]}}

{"status":"ok","data":{"active":{
  "hwnd":6817992,"title":"README.md - mypi - Visual Studio Code",
  "rect":{"x":672,"y":320,"w":1216,"h":808},"pid":18172
}}}
```

无前台窗口时 `active: null`。

## 为什么（技术根因）

| 方案 | 底层 | VS Code 前台 | 延迟 |
|------|------|-------------|------|
| **window-facts**（本工具） | Win32 `EnumWindows`/`GetForegroundWindow` | ✅ 不卡 | **~65ms** |
| Windows-MCP Snapshot | UIA 跨进程 COM 阻塞调用 | ❌ 挂起 60s（超时） | 卡死 |
| nuphus windows_list | Win32（毫秒级） | ✅ 不卡 | 3-16ms，但无活跃窗口 |

**根因**：UIA 的 `ElementFromHandle`/树遍历是跨进程 COM 同步调用，目标进程（Electron/VS Code）UI 线程不响应 WM 消息 → 无限阻塞（无 watchdog）。Win32 `EnumWindows` 是本地枚举，不跨进程请求 → 永不挂。

## 坐标系

`rect` 为屏幕物理像素，与 nuphus `desktop_perceive` 元素 rect **同一坐标系**（实测核对一致）——可直接用于 `desktop_mouse` 点击坐标。

## 实现

- `bin/window-facts.py`：Python + ctypes（user32.dll），零依赖，强制 UTF-8 输出
- 运行：`.mypi/mcp/venv/Scripts/python.exe bin/window-facts.py <cmd>`（或任意 python3）
- 测试：`window-facts.test.ts`（CLI 契约，注册进 run-all.ts）
