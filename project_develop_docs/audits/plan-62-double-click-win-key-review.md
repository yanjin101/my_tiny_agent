# 审查报告：plan 62 双击原语 + Win 键注入修复

> 创建日期: 2026-08-15 09:10
> 场景: plan 62（double-click-win-key）对抗式审查——openhandsocr-reviewer 实机验证（编译 C 程序实测 sizeof(INPUT)/SendInput 返回值/node arch），非仅代码走读
> 审查对象: 工作区未提交改动（ffi.ts/mcp-server.ts/types.ts/dispatch.ts/screen-bridge.ts + 测试）

## 结论

- 🔴 阻塞违规：2 项（SendInput 缓冲布局错误 + double 透传切断）——**均已在第二轮修复**
- 🟡 建议违规：2 项（测试锁定错误 ABI + 成功标准建立在未工作路径上）——**已随修复处理**
- 💭 小问题：修饰键抬起顺序/注释口径/setMockFfi 类型/cmdClick 延迟/sendInput 返回值检查——部分已处理

## 发现明细

### 🔴-1 SendInput 缓冲布局错误（x64 静默失败）→ 已修复
- 实机证据：x64 下 `sizeof(INPUT)=40`、union@8（wVk@8/wScan@10/dwFlags@12）；`Buffer.alloc(28)+sendInput(1,input,28)` → `ERROR_INVALID_PARAMETER`（cbSize 必须=40），返回 0 不检查——**所有 SendInput 键盘路径（keyPress 修饰键/typeUnicodeChar）在 x64 上是死路**
- **坑 102 归因修正**：plan 57 "Ctrl+Shift 切换失败" 真因 = SendInput 从一开始失败，非"Windows 模拟输入限制"——修复后需重估坑 102
- 修复：koffi struct/union 定义 INPUT + 运行时 ABI 探测（INPUT_LAYOUT）+ makeKeyboardInput helper + sendInputChecked 返回值检查（ERR_SCREEN_MCP_FFI + GetLastError）

### 🔴-2 double 参数在 screen-tools 分发层被丢弃 → 已修复
- 证据：dispatch.ts screen_click case 只传 x/y、cmdClick 丢 double、screen-bridge.ts adaptArgs 剥 double——大脑 cu_act 路径永远到不了双击
- plan 62 "参数透传自动生效" = 事实错误（透传路径被硬编码切断）
- 修复：dispatch.ts 透传 args.double → cmdClick → throttledMouse{double} → screen-bridge adaptArgs 保留 double → 引擎 click double 分支

### 🟡-3 测试锁定错误 ABI（空转风险）→ 已修复
- ffi.test.ts 硬编码 28/@4/@6 与实现同错——改为 INPUT_LAYOUT 真实偏移 + cbSize 断言 + x64/x86 分支断言

### 🟡-4 成功标准建立在未工作路径上 → 随修复处理
- spec 成功标准端到端回归依赖真实事件注入——修复后实机重验（坑 102 环境限制不阻塞）

## 合规确认（做对的）

- mouseDoubleClick 事件序列与 spec 逐字一致（move + down/up ×2 + 80ms）
- click handler 严格 `args.double === true` 判定（缺省/`"true"`/1 回单击）
- schema 单一事实源（double 可选不入 required）
- keyPress 纯修饰键路径行为保持（plan 57 回归语义正确）
- setMockFfi 测试隔离（try/finally 恢复）
- 零新依赖、测试串行注册

## 验证（修复后）

- `npm run verify` EXIT=0（typecheck + 全量测试 + check 25 项）
- workflow test/verify 门禁 EXIT=0
