# Instance Workflow: double-click-win-key — 双击原语 + Win 键注入修复

> 创建日期: 2026-08-15 08:50
> 场景: VS Code 启动能力缺口（plan 61 postmortem 遗留）——大脑 8+ 方式启动 VS Code 全受阻：keybd_event Win 键系统层面无效 + screen_click 无 hover/双击（文件关联不可行）。本次补工具能力。
> 当前阶段: Orient（Spec 阶段）
> 模板: develop-workflow（orient → design → implement → test → verify）

## 任务判据/验收要点（plan 62 聚焦版）

1. **双击原语**：screen_click 加可选 `double: true` → 双击左键（文件关联/启动应用/打开文件夹）
2. **Win 键修复**：修饰键（含 win）keyPress 改 SendInput 扫描码路径（系统快捷键识别——Win 打开开始菜单 / Win+R 运行对话框）
3. **回归**：大脑启动 VS Code 用组合模式（双击文件 / Win+R）能成功 → 三分屏完整闭环

## 关键决策/上下文

- 用户拍板（2026-08-15）："补工具能力（Recommended）——给 screen_click 加双击语义 + 修复 keybd_event Win 键注入"
- 现状代码：
  - `mouseClick`（ffi.ts:375）= move + 单次 left down/up（无双击）
  - `keyPress`（ffi.ts:388）：主键走 keybd_event；**纯修饰键才走 SendInput 扫描码**（sendModifierChord）；`win` 作为修饰键 + 主键（如 win+r）走 keybd_event → 系统快捷键无效（大脑实证）
  - `parseHotkeyKeys`（mcp-server.ts:741）：win → VK.LWIN 修饰键已支持
  - `screen_click` schema（types.ts:107）：只有 x/y，无 double 参数
- 坑 102 教训：实机 SendInput 模拟切换输入法不可靠（zh→zh 未变）——Win 键修复需实机验证（或接受部分有效）

## 待确认项

- [ ] spec 方案（双击参数 + Win 键扫描码路径）——用户已拍板方向

## 环境事实

- plan 61 已提交（3 commit，工作区干净）
- VS Code 当前关闭状态（e2e 残留）；大脑实证 keybd_event Win 键无效
