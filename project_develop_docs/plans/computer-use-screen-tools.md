# Plan: computer-use screen 工具服务（openhand_service/tools/）

> 创建日期: 2026-08-04 11:40
> 场景: design §10（从 engine 提取的业务参考清单）+ 开放问题 10 落点拍板（2026-08-04 用户定：`openhand_service/` 内）后的实现 plan。形态：**screen 工具服务 = 小脑唯一 MCP 面**（MCP stdio server），nuphus 降为内部实现细节——不走 MVP 的两次 MCP（小脑 → engine MCP → nuphus MCP），只维护一份工具 schema。
> 状态：已完成（2026-08-04；tools/ 模块 27 单测全过 + tsc + check 全绿。screen 工具服务 = 小脑唯一 MCP 面 + nuphus 内部封装；真实 nuphus 冒烟待壳接入生产阶段）
> 关联 spec: `project_develop_docs/specs/computer-use/architecture.md` + `project_develop_docs/specs/modules/openhands-client.md`（本 plan 实现时补充 screen 工具服务规格）
> 关联 design: `project_develop_docs/designs/computer-use/openhands-shell.md`（§10 提取清单 + D-T-3 传递方式 + §3.5.1 进程拓扑）

## 目标

从 engine.ts（MVP 验证产物，冻结参考）提取 screen 工具能力为独立模块，满足：

1. **唯一 MCP 面**：对外（小脑）暴露 12 个 `screen_*` 工具（MCP stdio server），小脑只见这一层 MCP
2. **nuphus 内部封装**：nuphus-mcp.exe（Rust，无 Node API）由工具服务 spawn + McpClient 调用，`desktop_*` 调用细节不外露（用户拍板：细节封装，不走两次 MCP）
3. **确定性信号保留**：digestPerceive 指纹跟踪（content_changed / no_progress）、鼠标节流（MOUSE_MIN_INTERVAL_MS=120）、window-title（确定性确认）、layout/clear-obstacles 原语、超时包装（≤5s）
4. **零新依赖**：McpClient 从 engine 复制（含 mcp types），nuphus 走 npm 包 `@nuphus/nuphus-mcp`（已有依赖）的 exe

## 变更范围

**新增**（`openhand_service/tools/`）：

| 文件 | 内容 | 来源 |
|------|------|------|
| `types.ts` | 12 个 `screen_*` 工具 schema + 返回类型（先类型后实现，硬规则） | engine.ts `MCP_TOOLS` |
| `mcp-client.ts` | 轻量 MCP client（spawn + initialize + tools/call），**从 engine 复制**（`mcp_service/mcp_tools/computer-use/archive/mcp/`，含 types） | engine 冻结参考（archive/） |
| `nuphus.ts` | NuphusBridge：spawn nuphus-mcp.exe 的 server 配置 + McpClient 封装 + `call()` 包装（desktop_* 调用统一入口） | engine `mk()` / `call()` |
| `throttle.ts` | `throttledMouse`（MOUSE_MIN_INTERVAL_MS=120 鼠标节流，防驱动 bug 坑 21） | engine `throttledMouse` |
| `timeout.ts` | `withTimeout`（工具调用超时预算） | engine `withTimeout` |
| `digest.ts` | `digestPerceive`（窗口/区域/全屏感知 → 消化摘要）+ `extractPerceive` + 指纹跟踪（content_changed/no_progress，Map 上限 64 + region 50px 网格归一化） | engine `digestPerceive`/`trackProgress` |
| `layout.ts` | window-title（复用 built-in-cli/window-facts CLI）+ layout-windows（win32-place.py）+ clear-obstacles（确定性逻辑） | engine `cmdWindowTitle`/`cmdLayoutWindows`/`cmdClearObstacles` |
| `dispatch.ts` | 12 工具分发 switch + withTimeout 包装 | engine `dispatchScreenTool` |
| `server.ts` | MCP stdio server（JSON-RPC 2.0，tools/list + tools/call，stdout 只走协议，日志走 stderr） | engine MCP server 模式 |
| `index.ts` | 门面（startScreenToolServer / NuphusBridge 组装） | — |
| `screen-tools.test.ts` | 单元测试（指纹跟踪/节流/分发映射/消化摘要，mock NuphusBridge） | — |

**修改**：
- `openhand_service/index.ts`：导出 tools 门面
- `test/run-all.ts`：注册 screen-tools 测试
- `project_develop_docs/specs/modules/openhands-client.md`：补充 screen 工具服务规格
- `AGENTS.md`：结构树补 `openhand_service/tools/`

**不动**：`mcp_service/mcp_tools/computer-use/archive/engine.ts`（冻结参考，不改——新实现复制其逻辑到 tools/，engine 保留历史注释指向新位置不必要，冻结即冻结）

## 前置条件

- [x] design §10 提取清单已确认（6 项：工具定义/确定性信号/鼠标节流/窗口事实/布局原语/超时包装）
- [x] 落点拍板（2026-08-04 用户）：`openhand_service/` 内
- [x] 深度集成形态拍板（2026-08-04 用户）：细节封装，不走两次 MCP——nuphus 是工具服务内部实现（Rust 无 Node API 是硬约束，已确认）
- [x] engine.ts 提取来源已研究（MCP_TOOLS 12 工具 schema、digestPerceive/trackProgress、throttledMouse、cmdWindowTitle/cmdLayoutWindows/cmdClearObstacles、McpClient、dispatch switch 全读）

## 分步执行

### Step 1: types.ts（先类型后实现）
- 12 个 `screen_*` 工具 schema（从 engine `MCP_TOOLS` 逐字提取）+ 返回类型（`ScreenPerceiveResult`/`LayoutResult`/`WindowTitleResult` 等）
- 验证：tsc --noEmit

### Step 2: mcp-client.ts（复制 McpClient）
- 从 `mcp_service/mcp_tools/computer-use/archive/mcp/mcp-client.ts` + `types.ts` 复制（MCP_PROTOCOL_VERSION/InitializeResult/CallToolResult/McpServerConfig 等）
- 文件头注释：来源（engine 冻结参考复制）+ 用途（NuphusBridge 内部桥接）
- 验证：tsc

### Step 3: nuphus.ts（NuphusBridge）
- `McpServerConfig`：`{ command: resolveNuphusBin(), args: [] }`——nuphus exe 路径解析（npm 包 `@nuphus/nuphus-mcp` 的 bin，平台自适应 win32-x64；环境变量 `NUPHUS_BIN` 覆盖，避免硬编码路径）
- `NuphusBridge`：lazy initialize + `call(tool, args)` 包装（错误映射 ERR_NUPHUS_* + withTimeout 5s）+ close（kill 子进程）
- 验证：单测（mock spawn / 配置断言）

### Step 4: throttle.ts + timeout.ts
- `throttledMouse(bridge, args)`：MOUSE_MIN_INTERVAL_MS=120 间隔节流（上次调用时间戳，未到间隔 sleep 补足）
- `withTimeout(p, ms, label)`：超时拒绝
- 验证：单测（节流间隔 / 超时）

### Step 5: digest.ts（感知消化 + 指纹）
- `extractPerceive`（从 nuphus desktop_perceive 原始返回提取 texts/elements/ocr/errHits——按 engine 实现）
- `trackProgress`（指纹 Map：normalizeProgressKey 50px 网格、上限 64、content_changed/no_progress≥3）+ `digestPerceive(bridge, targetHwnd?, region?)`
- 注意：TEMP_DIR 截图路径（`.mypi/temp/`，平台自适应，不硬编码——engine 用 CLI_ROOT/.run）
- 验证：单测（指纹相同/变化/no_progress 3 次/region 归一化/Map 上限）

### Step 6: layout.ts（Python 原语封装）
- `cmdWindowTitle(hwnd)`：调 built-in-cli/window-facts CLI（VENV_PY 解析 + `window-facts.py list`，execSync）——**复用现有 CLI，不重写**
- `cmdLayoutWindows(bridge, left, right)`：win32-place.py 原语 + 校验重试（engine 逻辑）
- `cmdClearObstacles(bridge, targetHwnd, targetKeyword)`：确定性移遮挡（≥90% 全屏 + 覆盖目标中心 + 标题不含关键字）
- 验证：单测（Python 脚本路径/参数断言，mock execSync——不真实跑 Python）

### Step 7: dispatch.ts（12 工具分发）
- `dispatchScreenTool(bridge, name, args)` switch（screen_perceive/region/window_title/scroll_page/act/scroll/back/click/layout_windows/clear_obstacles/hotkey/type）——从 engine `dispatchScreenTool` + `cmdAct`/`cmdBack`/`cmdClick`/`cmdScrollPage`/`cmdType`/`cmdHotkey` 提取
- 每个工具 withTimeout 5s 包装
- 验证：单测（映射/参数转换，mock bridge）

### Step 8: server.ts（MCP stdio server）
- tools/list → 12 工具 schema；tools/call → dispatch + 错误映射（ERR_SCREEN_TOOL_*）
- stdout 只走协议，日志走 stderr（engine 约定）
- 验证：单测（stdio 注入 mock——发 initialize/tools/list/tools/call JSON-RPC，断言响应）

### Step 9: 测试 + 验证
- `screen-tools.test.ts` 单测（各 step 验证项聚合）
- 全量：`npx tsx test/run-all.ts` + `npx tsc --noEmit` + `npm run check`（18 项）
- 真实冒烟（可选，手动）：spawn 工具服务 + tools/list + screen_window_title（确定性工具，不依赖屏幕交互）

### Step 10: 文档
- `specs/modules/openhands-client.md` 补 screen 工具服务（规格：唯一 MCP 面/12 工具/nuphus 内部封装/确定性信号）
- `AGENTS.md` 结构树补 `openhand_service/tools/`
- plan 状态 → 已完成（实现完成后）

## 验证（闭环，检查所有原始目标）

1. 唯一 MCP 面：server 只暴露 11 个 screen_*（tools/list 断言；不含废弃的 screen_scroll，滚动用 screen_scroll_page，对齐 check-workflow 白名单）——不走两次 MCP（nuphus 调用在 NuphusBridge 内部，测试断言无 desktop_* 外露）
2. nuphus 内部封装：dispatch 只调 bridge.call（desktop_* 只出现在 nuphus.ts）
3. 确定性信号：digest 指纹测试（content_changed/no_progress）+ window-title 复用 window-facts CLI
4. 节流/超时：单测覆盖
5. 全量回归：测试全过 + tsc + check 18 项 0 错误

## 不做（登记）

- **不集成 engine 的 CLI 驱动**（runKimi/cmdRun/cmdResume/mcpServe/httpMcpServe/cleanupReflexArc）——design §10 不提取项，由 openhands-client 其他部分重新实现
- **不给 nuphus 写 Node 绑定**（N-API）——远期深度集成方向（design §3.5.5 登记），不在本 plan
- **不改 engine.ts**（冻结参考）
