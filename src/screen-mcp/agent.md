# agent.md: screen-mcp（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是 screen 工具服务的引擎本体（自研 MCP server：GDI 截图 + Win32 FFI + v6 双通道 OCR + 自动放大 + YOLO 图标检测 + 15 个暴露 screen_* 工具），被消费层 src/screen-tools/ spawn 为 stdio MCP server。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/screen-mcp.md`（决策表/接口定义——本文件引用不复制）
> 关联 README: `src/screen-mcp/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| 引擎进程（src/screen-mcp/bin/screen-mcp.js mcp） | App（进程） | 消费层 spawn + JSON-RPC 进程边界；一次 spawn = 一次 MCP 会话，进程消亡状态即清 |
| ScreenToolContext（mcp-server.ts） | 进程内实例 | Paddle 懒加载单例 + 常驻 win OCR + GDI 截图会话 + ScreenshotCache（startMcpServer 内 new，闭包注入工具实现） |
| progressState（digest.ts） | 进程内实现细节 | "相对上次"指纹跨调用状态（content_changed/no_progress）——MCP 工具三态②，非 Scope owned state |
| ScreenshotCache（cache.ts） | 进程内实现细节 | 整图指纹 16 条 + 行基线 + contentRect 记忆（keyed by focus） |
| SCREEN_TOOLS（src/screen-mcp/src/types.ts） | 无状态常量 | 15 工具 schema 契约（14 暴露 + 1 内部原语 screen_window_move），工具面唯一事实源 |

> 明细见 spec §约束 + §核心决策；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**工具** → `SCREEN_TOOLS`（src/screen-mcp/src/types.ts）+ `tools` 表（mcp-server.ts）+ 消费层白名单（screen-tools EXPOSED_TOOL_NAMES）——**三处登记**
- 新增**感知环节** → mcp-server.ts 感知函数 + cache.ts/digest.ts 纯函数（指纹/diff/digest 可单测）
- 新增**确定性原语** → win32/ffi.ts FFI 函数 + mcp-server.ts 工具包装（零 OCR）
- 新增 **CLI 子命令** → index.ts 分发 + bin/screen-mcp.js help schema（CLI Harness help --json）
- vision 能力 → 复用 `src/ocr/`（import ../ocr/* 相对引用）；**注册主 agent 工具面 → 禁止**（computer-use 未注册拍板延续）

> 接口签名以 `src/screen-mcp/src/types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 新增工具三处登记（schema/实现/白名单）——schema 承诺参数与实现读取逐字段核对（roi/mid_hwnd 曾静默丢弃，08 审查 🟡-1/2）
2. vision 复用 `src/ocr/`（import ../ocr/* 相对引用，禁止复制 vision 文件）——双份维护 = 违规
3. 进程边界：消费层不 import 引擎（screen-tools→screen-mcp module-boundaries 红线）；引擎依赖方向唯一 = src/ocr/
4. 感知链路顺序不可乱：截图（GDI 会话优先，失败回退一次性）→ 指纹缓存命中 → 行级 diff 只 OCR 变化行 → 双通道并行 → IoU 择优合并 → 低置信 2x 放大质量择优替换 → digestPerceive → 写缓存/行基线；best-effort 任一步失败回退全量不阻断
5. 确定性信号语义勿改：content_changed（相对上次）/ no_progress（连续 3 次相同）/ blank_region（元素<3 且无文本）——消费方判定依赖
6. progressState 上限 64 + region key 50px 网格归一化（normalizeProgressKey）防坐标漂移无限增长；改动同步测试（resetProgress 隔离）
7. contentRect 记忆绑定窗口尺寸（尺寸变失效）；content 缓存独立 key（`${focus}:content`）防与整窗口缓存互相覆盖
8. 确定性原语（标题/激活/布局/清遮挡/输入）零 OCR——Win32 FFI 直调，不依赖 OCR 可用性
9. env 分流：SCREEN_MCP_ROOT（引擎根，bin 设置）vs OCR_*（vision 层）；无盘符硬编码（no-user-path）
10. 错误码 `ERR_SCREEN_MCP_*`（TS 侧）；vision 错误码 ERR_OCR_* 不动
11. 激活窗口：前台校验重试 ≤2 + ShowWindow + 点击兜底（坑 17 突破前台锁）；布局高度用工作区 getWorkArea（坑 62-3 非全屏）
12. 清遮挡只移 ≥90% 屏幕面积窗口，标题含 target_keyword 保留（x/y=-32000 移屏外）
13. 测试：self-test 断言全链路（模型/批量推理/性能/确定性原语/截图会话/工具面 14/win-ocr）+ ffi-smoke 真实窗口不 mock + smoke-screen-tools 全链路

## 文档地图

- spec: `project_develop_docs/specs/modules/screen-mcp.md`（决策表/接口定义/测试接缝）+ 主文档 `project_develop_docs/specs/modules/screen-tools.md`（整体 spec/决策表）
- design: `project_develop_docs/designs/screen-mcp.md`（终态：截图会话/行级 diff/ROI/自动放大）
- README: `src/screen-mcp/README.md`（外部认知）
- 审查专家: `.agents/agents/screentools-reviewer.md`（screen-tools / screen-mcp 审查知识——引擎无独立 reviewer）
- 测试: `src/screen-mcp/tests/smoke-screen-tools.mts`（全链路：entry.ts → MCP 面 → 引擎）+ `src/screen-mcp/bin/screen-mcp.js`（self-test / ffi-smoke 子命令）
