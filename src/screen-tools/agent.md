# agent.md: screen-tools（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是 screen 工具服务的消费层（MCP 面）——15 个暴露 screen_* 工具经 stdio/http MCP server 暴露，ScreenMcpBridge spawn 自研引擎 screen-mcp（进程边界）。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/screen-tools.md`（决策表/Scope 原语——本文件引用不复制）
> 关联 README: `src/screen-tools/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| 节流/指纹（throttle.ts `lastMouseTs`、digest.ts `progressState`） | App（进程级单例） | 模块级共享状态是预期语义（对齐参考源）；Map 上限 64 + region key 归一化 50px 网格 |
| ScreenMcpBridge（screen-bridge.ts） | App（实例 = 进程内单例） | 唯一 spawn 引擎点 + desktop_*→screen_* 映射；lazy 拉起 + 5s 调用预算 |
| MCP server（server.ts stdio / http-mcp.ts http） | App | stdio 单实例（close 后不可复用）；http 每请求独立 McpServer（connect 只能连一次） |
| 被管小脑会话身份 | 不在本模块 | 会话身份在壳层；本模块零 per-session 状态（勿引入 Map<sessionId,…>） |

> 明细见 spec §约束 + design §架构；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 **screen_* 工具** → `types.ts` EXPOSED_TOOL_NAMES 白名单 + `dispatch.ts` switch 分支（参数转换；引擎 15 工具同步登记——14 暴露 + 1 内部原语）
- 新增 **desktop_* 映射** → `screen-bridge.ts` TOOL_MAP（参数/返回值适配；未登记抛 ERR_SCREEN_MCP_UNKNOWN_TOOL）
- 新增 **返回类型** → `types.ts`（PerceiveResult/CmdResult/...；schema 单一事实源 = 引擎 tools/list 运行时拉，本表只定暴露面）
- 新增 **传输形态** → `server.ts`（stdio 协议）或 `http-mcp.ts`（streamable-http，每请求独立 McpServer）
- 新增 **确定性信号** → `digest.ts` trackProgress（content_changed/no_progress 程序强制，不靠 LLM 自觉）
- 新增工具**不注册**主 agent 工具面（computer-use 未注册拍板）；子 agent 经 MCP 直连（stdio spawn / http 8123）

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 进程边界：不 import 引擎（src/screen-mcp/）——红线（module-boundaries）；只经 ScreenMcpBridge spawn + JSON-RPC
2. 新增工具两处登记：EXPOSED_TOOL_NAMES + dispatch switch（引擎 14 同步）——漏一处 = 小脑不可见（工具面一致性）
3. 参数透传彻底性：schema 承诺可选参数逐参数对照透传（roi/mid_hwnd 曾静默丢弃）——dispatch 读取与 schema 描述逐字段核对
4. 路径零硬编码：env 注入（OCR_PROJECT_ROOT/OCR_VENV_PY/SCREEN_MCP_BIN/SCREEN_TOOLS_LOG_DIR）+ 项目内探测；不写盘符（no-user-path）
5. env 命名不混用：vision 层 OCR_*、引擎路径 SCREEN_MCP_*、日志 SCREEN_TOOLS_LOG_DIR
6. 错误码 `ERR_SCREEN_MCP_*` 前缀；mapError 保留 .code 透传（serve 兜底按 code 消费）；dispatch 未知工具 ERR_SCREEN_TOOL_UNKNOWN
7. 鼠标动作必须走 throttledMouse（≥120ms 人类节奏，坑 21 防驱动 bug）；禁止绕过直调 desktop_mouse
8. 工具调用 5s 超时预算（server.ts withTimeout / bridge callTimeoutMs 默认 5000）——对齐一步 ≤5s 验收标准
9. 零 per-session 状态：模块级共享（节流/指纹）是预期语义，勿改成 per-session；会话身份在壳层
10. 双实现同步：screen_layout_windows Python 路径（win32-place 硬编码 1280×1400）vs 引擎 FFI 路径——schema 注明差异，改动两处同步
11. http 长驻：每请求独立 McpServer（connect 只能连一次）；POST 响应后显式 close（防泄漏 +6.3MB）；GET SSE 不 close
12. stdout 只走协议、日志 stderr；entry/http-entry 信号兜底（防孤儿，坑 51）

## 文档地图

- spec: `project_develop_docs/specs/modules/screen-tools.md`（决策表/Scope 原语/测试接缝）
- design: `project_develop_docs/designs/screen-tools.md`（架构：消费层 + 引擎两层）
- README: `src/screen-tools/README.md`（外部认知）
- 审查专家: `.agents/agents/screentools-reviewer.md`（spec 决策表 + 已知坑）
- 测试: `src/screen-tools/screen-tools.test.ts`（全 mock）+ 引擎 self-test（`src/screen-mcp/bin/screen-mcp.js`）
