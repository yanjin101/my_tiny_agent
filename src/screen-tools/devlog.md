# devlog: screen-tools（模块过程记忆——决策/坑/演进/未决）

> 本文件是 screen-tools 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **entry.ts ⚠️ 遗留 stdio 进程入口**（审查标注）：生产无人 spawn——service 拉起 http-entry-screen（8123），小脑 mcpConfig 指 http URL；仅 smoke 测试保留。后续可评估移除。

## 决策记录

- **消费层/引擎两层架构**（08 移植）：ScreenMcpBridge spawn 自研引擎 screen-mcp（进程边界红线）——小脑只见 screen_* 11 工具白名单（EXPOSED_TOOL_NAMES），不见 desktop_* 内部原语。
- **不注册**（computer-use 未注册拍板延续）：子 agent 经 MCP 直连（stdio spawn / http 8123）；service 托管生命周期。
- **模块级共享状态是预期语义**：节流（throttle.ts lastMouseTs）/ 指纹（digest.ts progressState）模块级共享与参考源一致——**勿改成 per-session**（被管小脑会话身份在壳层，本模块零 per-session 状态）。
- **双实现同步**：screen_layout_windows Python 路径（win32-place，硬编码 1280×1400）vs 引擎 FFI 路径——schema 注明差异，改动两处同步。
- **参数透传彻底性**：schema 承诺可选参数逐参数对照透传（roi/mid_hwnd 曾静默丢弃）——dispatch 读取与 schema 描述逐字段核对。

## 坑记录

- **坑 21：鼠标动作必须走 throttledMouse**（≥120ms 人类节奏）：绕过节流直调 desktop_mouse 会触发驱动 bug——禁止绕过。
- **坑 51：孤儿进程**：长驻服务启动 + 后台任务管理无主 → 进程残留——entry/http-entry 信号兜底（stdout 只走协议、日志 stderr）+ service 管理生命周期（plan 10，坑 51/55 不靠 agent 自觉拉起/关闭）。
- **坑：roi/mid_hwnd 参数静默丢弃**（08 审查 🟡）：新增工具两处登记（EXPOSED_TOOL_NAMES + dispatch switch）后逐字段核对透传——漏一处 = 小脑不可见（工具面一致性）。

## 演进里程碑

- **2026-08-09（plan 10）**：http 长驻 8123 service 托管（实测 40 倍加速；进程生命周期程序化管控）
- **2026-08-09（plan 08）**：移植完成（用户拍板，参考源 `openhand_service/tools/` 剩余 + 引擎 09 子计划）；消费层测试 29 绿 + 对抗式审查 agent-21/22（0🔴 12🟡 已处置）+ postmortem 落盘 audits/2026-08-09-screen-tools-review.md
- **2026-08-05**：win32-place.py 迁入本目录（布局原语；参考源 MYPI_REF）
