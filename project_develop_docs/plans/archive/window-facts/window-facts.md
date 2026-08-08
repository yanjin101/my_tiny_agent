# Plan: Window-Facts 窗口事实源（Win32 只读查询 CLI）

> 创建日期: 2026-08-03 13:31
> 场景: spec `window-facts.md` + design `window-facts.md` 落地——纯 Win32 窗口事实源，替代会卡的 Windows-MCP Snapshot（VS Code 前台 UIA 挂起 60s）。Python + ctypes 零依赖，毫秒级、永不挂。
> 状态: 已完成（2026-08-03：list/active 实测 ~65ms，active 准确反映前台切换，坐标系与 nuphus 核对一致）

## 步骤

- **S1** `built-in-cli/window-facts/bin/window-facts.py`：ctypes 调 user32（EnumWindows 回调 + GetWindowTextW + GetWindowRect + GetWindowThreadProcessId + GetForegroundWindow）；list / active / help --json / self-test 四命令；JSON 输出；ERR_XXX 错误码
- **S2** 测试 `built-in-cli/window-facts/window-facts.test.ts`（spawn venv python，测 help JSON Schema / 未知命令错误码 / list/active 输出结构；不依赖真实窗口状态）
- **S3** VS Code 场景实测：`list` + `active` 毫秒级 + 与 nuphus windows_list 坐标系核对 + 与 Snapshot 的窗口列表对照（VS Code 前台不卡）
- **S4** SKILL.md 更新：window-facts 为窗口事实源（决策链：facts → activate → perceive），Snapshot 弃用
- **S5** 验证：npm run check + npm test 全绿

## 验收

- [x] `window-facts list` 返回可见窗口 JSON（含 mypi VS Code 窗口）
- [x] `window-facts active` 返回当前前台窗口（VS Code 前台时即 VS Code）
- [x] 全部毫秒级（实测 65-93ms）
- [x] VS Code 前台场景不挂（对比 Snapshot 60s 超时）
- [x] check + 测试全绿
