# Plan: MCP 客户端模块（MVP 极简，出厂预装 Windows-MCP + browser-use）

> 创建日期: 2026-08-03 09:40
> 场景: mypi 需要调用第三方 MCP server 能力（check 的 computer_use 视觉检测主通道 + 浏览器能力）——做 mypi 通用 MCP 客户端（MVP：stdio 传输 + tools/list + tools/call，零依赖手写 JSON-RPC），出厂预装 Windows-MCP（桌面检测）+ browser-use（浏览器）到**项目内置 venv**，mcp_call 开箱即用
> 依据: `specs/modules/mcp-client.md`、`designs/mcp-client.md`、`research/2026-08-03-0856-computer-use-best-practices.md`（3.5.5 预装候选深度研究）

> 状态：已完成（2026-08-03）
> 实现偏差说明：
> - **MCP 配置独立读取**：不走 loadConfig()（用户全局配置优先会吞掉项目 [mcp]），改为 `loadMcpConfig()` 直接读项目 config.toml——MCP 是"项目出厂预装"语义（command 相对路径指向项目 venv），见 `src/tools/builtins/mcp/config.ts` 文件头注释
> - **command 相对路径 resolve**：config.toml 中 command 以 `.` 开头时，运行时转绝对路径（相对项目根 cwd）
> - **config.ts 导出 parseToml**（供 mcp/config.ts 复用）；config.ts 的 AppConfig 加 `mcp?` 字段（extractSections 有 mcp case，但实际 MCP 配置走独立读取，该字段为兼容保留）

## 设计取舍记录（供执行者理解，design 只写终态）

- **手写 JSON-RPC 而非官方 SDK**：官方 `@modelcontextprotocol/sdk` 17 个硬依赖（11 个 HTTP/OAuth 相关 stdio 用不到），MVP 只要"拉起 2 个 server 调工具"，零依赖手写 ~150 行更符合 mypi 可移植定位；等 MCP 生态成熟（需 OAuth/流式）再迁 SDK
- **单一 `mcp_call` 工具而非动态注册**：MCP 工具名作为参数传入，不运行时改 registry；动态注入（listTools → 注册）放 Phase 2
- **按需拉起非常驻**：首次调用 spawn → initialize → 调用；空闲超时（5min）kill；每次串行
- **预装 ≠ 依赖**：MCP 未启用/未安装 → `isError` + hint，不阻断主流程
- **项目内置 venv 安装**（用户要求"直接装在项目"）：`.mypi/mcp/venv`（git 忽略的运行时数据）+ `uv pip install windows-mcp browser-use`；启动命令已验证：`venv/Scripts/python.exe -m windows_mcp serve`、`venv/Scripts/browser-use.exe --mcp`（均握手通过、tools/list 正常）
- **本 plan 不做 check 的 computer_use 接口**（那是消费方，后续单独 spec）——只做"agent 能调 MCP 工具"的通用能力

## 变更范围

**新增：**
```
src/tools/builtins/mcp/
├── types.ts          — MCPCallArgs + MCP 协议最小类型（initialize/listTools/callTool）
├── mcp-client.ts     — McpClient 类（spawn + JSON-RPC 收发 + 4 方法 + close）
├── mcp-call.ts       — mcpCallTool（Tool 实现）
├── config.ts         — parseMcpConfig（读 config.toml [mcp] 节）
├── mcp-client.test.ts — 单测（JSON-RPC 收发 / 配置解析）
└── index.ts          — export { mcpCallTool }
src/tools/docs/mcp.md — mcp_call 工具描述（用法 + 预装 server + 隐私警告）
scripts/setup-mcp.sh  — 项目内置 venv 安装脚本（uv venv + uv pip install 两包）
```

**修改：**
```
src/tools/builtins/index.ts  — 导出 mcpCallTool（注册进 ToolRegistry）
config.toml                  — 加 [mcp] 节（含 windows/browser 两个 server，指向 venv 命令）
package.json                 — 加 "mcp:setup" script
src/tools/README.md          — 结构树加 mcp/ 目录
AGENTS.md                    — 项目结构树加 scripts/setup-mcp.sh（若树中有 scripts/）
```

## 分步实施

### Step 0 — 项目内置 venv 安装（已完成验证）

- `.mypi/mcp/venv`（uv venv，Python 3.13）+ `uv pip install windows-mcp browser-use`
- 验证：`python -m windows_mcp serve` / `browser-use.exe --mcp` 握手 + tools/list 通过 ✅
- 补 `scripts/setup-mcp.sh`（可复现安装，供其他机器/重装用）+ `package.json` 加 `"mcp:setup"`

### Step 1 — MCP 协议类型 + JSON-RPC 核心（types.ts + mcp-client.ts）

- `types.ts`：`MCPCallArgs { server, tool, args? }`；`McpServerConfig { command, args, enabled }`；MCP 协议最小类型（InitializeRequest/ListToolsRequest/CallToolRequest + 响应）
- `mcp-client.ts` `McpClient` 类：
  - `spawn(command, args)` → 子进程（stdin/stdout pipe，windowsHide）
  - JSON-RPC 收发：写 `{jsonrpc, id, method, params}` 到 stdin；stdout 按行读 JSON，按 `id` 匹配 resolve/reject；`id` 从 1 递增
  - `initialize()`：发 initialize → 收响应 → 发 `notifications/initialized`
  - `listTools()`：tools/list（Phase 2 用，MVP 留接口）
  - `callTool(name, args)`：tools/call
  - `close()`：kill 子进程
- **验证**：单测——注入假子进程（echo 脚本模拟 MCP server：初始化握手 + callTool 响应）→ 验证消息格式与解析

### Step 2 — 配置解析 + mcp_call 工具（config.ts + mcp-call.ts）

- `config.ts` `parseMcpConfig(config)`：从 config 的 `mcp` 节读 `{enabled, servers: {name: {command, args, enabled}}}`；server 缺失 `enabled` 默认 true
- `mcp-call.ts` `mcpCallTool`：按 `designs/mcp-client.md` §3 错误处理（ERR_MCP_DISABLED / SERVER_NOT_FOUND / SERVER_DISABLED / SPAWN_FAILED / INIT_FAILED / CALL_FAILED）+ hint；成功返回工具结果字符串
- `index.ts` 导出；`builtins/index.ts` 注册
- **验证**：单测——配置解析（无 mcp 节 / 部分 server / 禁用）；mcp_call 错误分支（未启用/未找到/未安装）

### Step 3 — 文档 + 注册 + 闭环

- `src/tools/docs/mcp.md`：用法（server 列表、示例调用）、预装 server 说明、**隐私警告（Windows-MCP 截整个桌面）**、概率性声明
- `config.toml` 加 `[mcp]` 示例（含 windows/browser 两个 server，command 指向 venv）
- `src/tools/README.md` 结构树加 mcp/
- 注册到 `builtins/index.ts`
- **验证**：`npm run check`（模块结构/tool-naming 合规）+ `npm test`（新增用例全过）

## 成功标准（闭环验证命令）

```
npm run check   — 18 项全绿（含 module-structure: mcp/ 有 types.ts）
npm test        — 新增 mcp-client 用例全过（JSON-RPC 收发 / 配置解析 / 错误分支）
```

- 集成验证：`mcp_call({server:"windows", tool:"Screenshot"})` 真实调用项目 venv 内 windows-mcp 返回截图（环境已具备：venv 装好、握手通过）
