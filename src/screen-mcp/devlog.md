# devlog: screen-mcp（模块过程记忆——决策/坑/演进/未决）

> 本文件是 screen-mcp 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

（暂无/待补充）

## 决策记录

- **引擎/消费层进程边界**（红线）：screen-tools 不 import 引擎（module-boundaries）——只经 ScreenMcpBridge spawn + JSON-RPC 进程边界；引擎依赖方向唯一 = src/ocr/。
- **vision 复用 src/ocr/**（09 移植核心决策）：同源双通道（paddle/win-ocr/merge/upscale）已由 07 移植为独立引擎——**不重复移植**，import 改 `../ocr/*`（双份维护 = 违规）。
- **引擎不注册**（computer-use 未注册拍板延续）：唯一入口 = `bin/screen-mcp.js`（SCREEN_MCP_BIN env 探测）；工具面 schema 单一事实源在引擎（MCP tools/list 运行时拉），消费层只按白名单暴露。
- **感知链路顺序固定**：截图（GDI 会话优先，失败回退一次性）→ 指纹缓存命中 → 行级 diff 只 OCR 变化行 → 双通道并行 → IoU 择优合并 → 低置信 2x 放大质量择优替换 → digest 信号；best-effort 任一步失败回退全量不阻断。
- **确定性原语零 OCR**：标题/激活/布局/清遮挡/输入走 Win32 FFI 直调（user32/gdi32），不依赖 OCR 可用性。
- **确定性信号语义勿改**：content_changed（相对上次）/ no_progress（连续 3 次相同）/ blank_region（元素<3 且无文本）——消费方判定依赖。

## 坑记录

- **坑：roi/mid_hwnd 参数静默丢弃**（08 审查 🟡-1/2）：schema 承诺的参数与实现读取不一致——新增工具三处登记（schema/实现/白名单）后逐字段核对（roi/mid_hwnd 曾静默丢弃）。
- **坑 17：激活窗口前台锁**：Windows 前台锁限制激活——前台校验重试 ≤2 + ShowWindow + 点击兜底突破。
- **坑 62-3：布局高度用工作区**：非全屏窗口布局高度必须用工作区 getWorkArea，勿用屏幕全高。

## 演进里程碑

- **2026-08-09（plan 09）**：移植完成（08 的引擎侧子计划）——参考源 `mcp_service/mcp_tools/screen-mcp/`，vision 复用 07 已移植 src/ocr/；self-test 10/10 + 全链路 smoke exit=0；审查见 08 主计划（agent-21/22，12 🟡 处置）
- **2026-08-05（旧 mypi）**：screen-mcp 原实现优化 + 复盘（audits/postmortem-2026-08-05-screen-mcp.md）
- **2026-08-15（plan 64）**：cu_input_method 中英模式检测修复——Imm32（ImmGetConversionStatus）对 TSF 输入法（微软拼音 Win10/11）无效（ImmGetContext 返回 NULL，TSF 不走传统 IME 上下文）；改 **Paddle OCR 放大 3x 读任务栏指示器 label**（区域 (w-300,h-42,90x34)，「中/拼」→ zh、「英/E」→ en，置信阈值 0.7 防低置信误判）；**keyPress 纯 shift 走 keybd_event**（SendInput+SCANCODE 对 TSF 中英切换无效——plan 62 修饰键 SendInput 改造的回归，实测 keybd_event 有效）；`ocr/bmp.ts` 新增 scaleBmp（最近邻放大，小字号 OCR 增强）；`imeModeToInputMethod` 纯函数（Imm 兼容输入法用，保留）
