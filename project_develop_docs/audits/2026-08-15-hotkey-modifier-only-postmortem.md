# Postmortem: hotkey-modifier-only（plan 57）

> 创建日期: 2026-08-15 06:05
> 场景: plan 57（screen_hotkey 支持纯修饰键）实施 + 审查 + 实机验证后的复盘。

## 过程合规

- 小改动（<60 行，screen-mcp 引擎内单模块）——按委托决策表"小修复/单点改动可自己开发"自干
- spec/design/plan 三件套 → 实施 → 测试（hotkey-parse 7 用例）→ 审查（自查）→ 实机验证

## 关键发现：模拟按键切输入法不可靠（Windows 物理边界）

**实机验证**（SendInput + 扫描码发 Ctrl+Shift / Win+Space）→ 输入法都未切换（zh→zh）。根因：
1. keybd_event/SendInput 模拟的**系统级快捷键**（输入法切换）受 Windows 识别限制——硬件级/特定 flag 才可靠
2. 纯修饰键（无主键）的组合对系统快捷键尤其敏感

**但解析层修复有效**：Ctrl+Shift 不再报"无法解析按键"（plan 57 核心），未来真实键盘/硬件注入场景可用。

## 坑记录 + 预防分流

- 坑 102（2026-08-15）：**模拟按键触发系统快捷键（输入法切换）不可靠**——keybd_event/SendInput 对 Ctrl+Shift/Win+Space 切换输入法无效。**预防**：📖 输入法切换不依赖模拟按键，改确定性方案（点击图标 + 视觉记忆移开鼠标确认 / 或未来 WM_INPUTLANGCHANGEREQUEST）；🔒 无法静态检查

## 验证

- hotkey-parse 7 用例全绿；check --strict EXIT=0；typecheck 通过
- 实机：Ctrl+Shift 解析 ok（不再报错）但切换未触发（zh→zh）——如实记录

## 结论

plan 57 解析层完成（Ctrl+Shift 可用，不报错）。实际切换输入法需确定性方案（非模拟按键）——由"视觉记忆"plan（光标位置/遮挡确认）承接。
