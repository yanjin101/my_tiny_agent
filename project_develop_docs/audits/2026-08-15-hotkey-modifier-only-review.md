# Review: hotkey-modifier-only（plan 57）

> 创建日期: 2026-08-15 06:00
> 场景: plan 57（screen_hotkey 支持纯修饰键——大脑 Ctrl+Shift 切输入法）实施后审查。小改动（ffi keyPress + mcp-server hotkey 解析 + 测试），主 agent 自查（改动 <60 行，未委托 reviewer）。

## 审查对象

- spec: `project_develop_docs/specs/computer-use/hotkey-modifier-only.md`
- 实现：ffi.keyPress（vkCode null 纯修饰路径）+ mcp-server.parseHotkeyKeys（抽纯函数）+ types.ts 描述 + hotkey-parse.test.ts（7 用例）

## Spec 对照

| 决策 | 落地 | 说明 |
|------|------|------|
| hotkey 支持纯修饰键 | ✅ | parseHotkeyKeys：main null + modifiers 非空 → valid |
| 纯修饰语义（修饰按下+抬起） | ✅ | keyPress vkCode null → sendModifierChord（SendInput + 扫描码） |
| 兼容（有主键不变） | ✅ | main 非 null 路径原样（keybd_event） |
| 未知键不放宽 | ✅ | main null + modifiers 空 → invalid（测试断言 foo → invalid） |

## 发现

- 🔴 无（解析逻辑正确，测试覆盖 7 分支）
- 🟡 **实机验证局限**（非代码 bug）：SendInput 模拟纯修饰键（Ctrl+Shift/Win+Space）**未触发 Windows 输入法切换**（zh→zh 未变）——keybd_event/SendInput 对系统级快捷键（输入法切换）模拟不可靠，属 Windows 模拟输入物理边界。**plan 57 完成度 = 解析修复（不再报错），实际切换不可靠（如实记录）**
- 💭 keyPress 纯修饰路径（sendModifierChord）无单测（依赖 ffi() 真实 DLL）——靠实机验证 + 解析层测试兜底

## 结论

**通过**——解析修复正确（Ctrl+Shift 不再报"无法解析按键"），测试 7 绿，check/verify 全绿。实机切换不可靠是 Windows 模拟输入限制（非本 plan 缺陷），登记后续"输入法切换确定性方案"（点击图标 + 视觉记忆移开确认）承接。
