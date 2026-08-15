# Postmortem：plan 62 双击原语 + Win 键注入修复

> 创建日期: 2026-08-15 09:15
> 场景: plan 62 完成复盘——VS Code 启动能力缺口（无双击 + Win 键注入无效）从工具能力补到对抗式审查发现底层 ABI 错误，记录决策/坑/归因修正

## 过程复盘

### 触发源
- e2e 反复卡在"VS Code 打不开"：大脑 8+ 方式尝试受阻（keybd_event Win 键系统层面无效 + 无双击工具）——plan 61 postmortem 列为独立遗留项
- 用户拍板"补工具能力"：screen_click 双击原语 + 修复 keybd_event Win 键注入

### 实施与审查
1. 第一轮 coder：mouseDoubleClick + keyPress 修饰键 SendInput 重构 + 测试——单测全绿
2. **对抗式审查（实机验证）发现 2 个阻塞**：
   - 🔴#1 SendInput INPUT 缓冲布局错误：x64 下 sizeof(INPUT)=40/union@8，代码 28/@4/@6（x86 布局）→ 所有 SendInput 键盘路径静默失败（ERROR_INVALID_PARAMETER 返回 0 不检查）
   - 🔴#2 double 参数在 screen-tools 分发层被丢弃（dispatch.ts + screen-bridge.ts）——大脑路径永远到不了双击
3. 第二轮 coder：修 INPUT 布局（koffi 结构体 + 运行时 ABI 探测 + makeKeyboardInput + 返回值检查）+ 打通 double 透传——全绿

### 关键归因修正（坑 102）
- 坑 102（plan 57 记录）："Ctrl+Shift 切换输入法失败（zh→zh）= Windows 模拟输入物理边界"——**归因错误**：真因 = SendInput 缓冲从开始在 x64 上失败（cbSize=28 → ERROR_INVALID_PARAMETER），输入根本没注入成功
- 教训：负结果实验的归因需验证"注入是否真的发生了"，不能直接归因平台限制

## 坑与决策记录

| 项 | 内容 | 预防分流 |
|----|------|---------|
| 审查发现 🔴#1 | SendInput 缓冲 x64 布局错误（28/@4/@6 vs 40/@8/@10）→ 静默失败 | 🔒 测试改真实 ABI 断言（INPUT_LAYOUT + cbSize/offset 运行时探测）+ sendInputChecked 返回值检查（失败抛 ERR_SCREEN_MCP_FFI 不静默） |
| 审查发现 🔴#2 | double 参数分发层被丢弃（dispatch/screen-bridge） | 🔒 dispatch 层测试断言透传（double:true → 下游收到） |
| 坑 102 归因修正 | "Windows 模拟输入限制" → SendInput 缓冲错误 | 📖 本 postmortem + spec §功能范围记录；修复后实机重验 Ctrl+Shift 切换 |
| 设计缺陷 | design 草案复刻错误布局（28/@4/@6） | 🔒 审查必带实机验证（ABI 类问题代码走读发现不了）——对抗式审查价值实证 |

## 遗留（独立议题）

- **实机端到端回归**：修复后需实机验证 Win+R / Ctrl+Shift / 双击文件（坑 102 环境限制可能仍部分存在——本次修的是确定性的缓冲错误，系统快捷键是否全识别待实机确认）
- mouse_event 已弃用（鼠标点击仍用）——后续可换 SendInput 统一（与键盘修复一致），独立小优化
- cmdClick 固有延迟（sleep 800 + throttle 120）——双击端到端 ~900ms 附加延迟，计时注意
- `.mypi/handoff.md` 过期（停留在 plan 35）——需更新（coder 报告）

## 结论

plan 62 目标达成：双击原语（含消费层透传）+ Win 键修饰键 SendInput 扫描码路径 + **底层 ABI 修复（x64 SendInput 从死路复活）**。对抗式审查的实机验证价值凸显——纯代码走读发现不了 ABI 错误。遗留实机端到端回归（系统快捷键识别度待确认）。
