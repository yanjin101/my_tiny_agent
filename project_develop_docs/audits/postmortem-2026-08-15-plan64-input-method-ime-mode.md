# Postmortem：plan 64 cu_input_method IME 中英模式检测修复

> 创建日期: 2026-08-15 11:30
> 场景: plan 64 完成复盘——cu_input_method 恒 zh 无法反映 shift 中英切换（打字路径错乱根因之一）。记录方案演进（Imm32 → OCR label）、坑（TSF 输入法 Imm32 不可用 / SendInput shift 无效）、修复落地。

## 结果

1. **`cu_input_method`（screen_input_method）现返回实际输入模式**：Paddle OCR 放大 3x 读任务栏指示器 label（「中/拼」→ zh、「英/E」→ en），置信阈值 0.7；布局 en 直接返回 en；OCR 不可用回退布局结论
2. **`screen_hotkey shift`（keyPress 纯 shift）现走 keybd_event**——修复 SendInput+SCANCODE 对 TSF 中英切换无效的回归（plan 62 修饰键 SendInput 改造引入）
3. 实机验证：screen_act 激活 → shift → screen_input_method 三次状态 `zh → en → zh` ✓（修复前恒 zh）

## 过程中的方案演进（重要教训）

- **方案 1：ImmGetConversionStatus（Imm32）**——实测无效：微软拼音（Win10/11）是 **TSF 输入法**，`ImmGetContext` 返回 NULL，Imm32 API 拿不到中英模式。**假设 Win32 API 可靠前先验证目标输入法是否走 Imm32**（TSF 时代大多数输入法不走）。
- **方案 2：win OCR 读任务栏 label**——读"中"OK、读"英"失败（小字号），且指示器位置会漂移（任务栏折叠/状态变化）。**单 OCR 通道不可靠，需放大 + 聚焦 + 置信阈值**。
- **方案 3（落地）：Paddle OCR 放大 3x 聚焦指示器区域**（(w-300,h-42,90x34)）——"中/英"放大后 conf≈1.0，稳定。

## 坑（预防分流）

- **坑 1：TSF 输入法 Imm32 不可用**（GetKeyboardLayout 只判布局 LCID，ImmGetContext NULL）——检测"输入法中英模式"在 Win10/11 用 OCR label 兜底（Paddle 放大）。预防：screen_input_method 描述已注明语义与兜底路径。
- **坑 2：SendInput SCANCODE 修饰键对 TSF 中英切换无效**（plan 62 回归）——纯 shift 中英切换必须 keybd_event。预防：keyPress 纯 shift 特判已代码化（ffi.test 断言 keybd_event 路径）。
- **坑 3：OCR 小字号误判**（Paddle 把"英"误读"中(0.3)"低置信）——置信阈值 0.7 已代码化。

## 改进点

- `screen_type` 的 typeText 双通道问题（字母虚拟键 + 符号 UNICODE，中文态错乱）**未在本 plan 修复**——本 plan 只修检测侧 + shift 切换；打字工具本身的输入法绕过（全 UNICODE 或强制英文）另立追踪。
- 指示器位置漂移（任务栏折叠）时检测回退布局 zh——低频可接受，后续可加"win OCR 定位候选 + Paddle 精读"两段式。
