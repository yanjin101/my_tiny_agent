# 坑 103: 归档 plan 后代码残留（plan 58 归档 → cursor_pos/z_order/occlusion 残留 5 文件）

> 创建日期: 2026-08-15 07:20
> 场景: plan 58（Win32 视觉记忆）用户拍板归档（"太复杂，先做 YOLO"）——三件套移到 archive/，但**代码残留未清理**：ffi.ts/mcp-server/types/dispatch/测试的 screen_cursor_pos/screen_z_order/screen_occlusion 残留，残留 import（coveringWindows）致 npm test 报错。

## 现象

- plan 58 归档（文档移 archive/）后，代码里仍有 plan 58 实现：
  - `ffi.ts`：getCursorPos/enumWindowsZOrder/rectsOverlap/coveringWindows（18 处）
  - `mcp-server.ts`：3 工具实现 + 注册 + import
  - `types.ts`：SCREEN_TOOLS 3 条目
  - `screen-tools`：EXPOSED/OBSERVE/REQUIRED 3 条 + dispatch 3 case
  - 测试：5 用例
- npm test 报 `SyntaxError: ffi.ts does not provide an export named 'coveringWindows'`——残留 import 指向已删函数

## 根因

- 归档 plan 只移了文档（spec/design/plan），**代码残留没同步清理**——"归档"语义被窄化为"文档归档"

## 修复

- git checkout ffi.ts/ffi.test.ts（回到 plan 57 提交）+ 手动删 mcp-server/types/dispatch/测试的 plan 58 残留 + 修正计数注释（19→16 等）——全清后 grep 零命中

## 预防

- 📖 归档 plan = 文档 + 代码双清（spec/design/plan 移 archive + 实现代码删干净）；🔒 removed-symbols check 只拦"已删符号复活"不拦"未删干净"——靠审查兜底（本次即清理时发现）
- 方向变更（如 plan 58→59）时，先清旧 plan 残留再开新 plan

## 状态

- 已修（plan 59 收尾——残留全清 + 验证全绿）
