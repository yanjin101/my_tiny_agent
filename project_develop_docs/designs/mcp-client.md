# MCP 客户端模块设计

> 创建日期: 2026-08-03 09:30
> 场景: 实现 spec `specs/modules/mcp-client.md`——mypi 通用 MCP 客户端（MVP 极简），出厂预装 Windows-MCP + browser-use，作为视觉检测/浏览器能力的可选通道
> 前置: `specs/modules/mcp-client.md`、`research/2026-08-03-0856-computer-use-best-practices.md`（3.5.5 预装候选深度研究）

## 1. 核心决策

### 决策 1：MCP 客户端实现方式（三方案评估）

| 方案 | 内容 | 评估 |
|------|------|------|
| **A. 官方 SDK 轻量子集** | `@modelcontextprotocol/sdk` 的 `Client` + `StdioClientTransport` | ❌ 官方 SDK **17 个硬依赖**，其中 11 个是 HTTP/OAuth 相关（cors/hono/express/eventsource/jose/pkce-challenge），stdio 场景完全用不到——装它把 express 全家拖进 mypi，与"MVP 极简"冲突 |
| **B. 手写轻量 JSON-RPC 客户端** | 自己实现 stdio spawn + JSON-RPC 消息（initialize/tools/list/tools/call），~150 行，零依赖 | ✅ MCP stdio 协议本质是"JSON-RPC 2.0 over stdin/stdout"，核心只有 4 个方法；mypi 只需拉起 2 个 server 调工具，不需要 OAuth/流式/资源。**零依赖、可控、符合 mypi 哲学** |
| **C. 配置外部 CLI 命令** | spawn `uvx windows-mcp` 的命令行子命令 | ❌ 两个 server 都是 MCP 协议（JSON-RPC over stdio），不是 CLI 子命令形态；且每次协议演进要改 mypi |

**选择 B（手写轻量客户端）**：
- MCP stdio 协议 = JSON-RPC 2.0 over 子进程 stdin/stdout（每行一个 JSON 消息），**协议本身简单且稳定**（2025 年 6 月冻结的 MCP 规范，tools 部分无大改）
- 零依赖 = 不破坏 mypi "可移植/轻量"定位（check CLI 也是零依赖的）
- 等 MCP 生态成熟（server 变多、需要 OAuth/流式）再迁官方 SDK——接口留好，迁移成本低
- **不照搬 codex 的完整 MCP 客户端层**（connection_manager/elicitation/tool_catalog 数百文件）——mypi 只需"拉起一个 server、列工具、调工具"

### 决策 2：工具暴露形态

| 方案 | 内容 | 评估 |
|------|------|------|
| **A. 单一 `mcp_call` 工具** | 一个 Tool 按 `{server, tool, args}` 调用任意 MCP 工具 | ✅ 极简；schema 由参数声明；MCP 工具名作为参数，不动态注册 |
| B. 动态注册 MCP 工具 | listTools 结果逐个注册为 ToolRegistry 工具 | ❌ 需运行时改 registry + schema 转换，复杂；MVP 不需要 |

**选择 A**：`mcp_call({server, tool, args})` 一个工具入口，MCP server 的工具名作为参数传入。MCP 工具动态注入（B）放 Phase 2。

### 决策 3：配置来源

**config.toml `[mcp]` 节**（与现有 providers/models 配置同构，内置 TOML 解析器已支持嵌套节）：

```toml
[mcp]
enabled = true

[mcp.servers.windows]
command = "uvx"
args = ["windows-mcp", "serve"]
enabled = true

[mcp.servers.browser]
command = "uvx"
args = ["browser-use", "--mcp"]
enabled = false
```

### 决策 4：生命周期

- **按需拉起，非常驻**：首次 `mcp_call` 时 spawn 子进程 → initialize 握手 → 调用；server 空闲超时（如 5min）后 kill
- 每次调用**串行**（一个 server 一次一个请求，不并发）——MVP 场景（check 视觉检测）不需要并发
- server 未启用/未安装 → `isError: true` + 明确错误信息，**不阻断主流程**

## 2. 模块结构

```
src/tools/builtins/mcp/
├── types.ts          ← MCPCallArgs 类型（server/tool/args）+ MCP 协议类型（InitializeRequest/ListTools/CallTool 最小集）
├── mcp-client.ts     ← McpClient 类：spawn + JSON-RPC 收发 + initialize/listTools/callTool + close
├── mcp-call.ts       ← mcpCallTool（Tool<MCPCallArgs> 实现，读配置、实例化客户端、调工具）
├── config.ts         ← parseMcpConfig(config) → { servers: { name: { command, args, enabled } } }
└── index.ts          ← export { mcpCallTool }
```

### McpClient 类（mcp-client.ts）

```ts
class McpClient {
  constructor(server: McpServerConfig)  // command/args 来自配置
  async initialize(): Promise<void>     // spawn + initialize 握手（protocolVersion/clientInfo）
  async listTools(): Promise<MCPTool[]> // tools/list（Phase 2 用，MVP 可留接口）
  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> // tools/call
  async close(): Promise<void>          // kill 子进程
}
```

**JSON-RPC 核心**（内部）：
- 请求：`{jsonrpc:"2.0", id, method, params}`，从 `id=1` 递增
- 响应：匹配 `id` → resolve；`error` 字段 → reject
- stdio：子进程 stdin 写 JSON 行，stdout 按行读 JSON
- 初始化：`initialize` 响应后必须发 `notifications/initialized` 通知

### mcp_call 工具（mcp-call.ts）

```ts
export const mcpCallTool: Tool<MCPCallArgs, string> = {
  name: "mcp_call",
  description: "调用 MCP server 工具（概率性/可选通道，结果不可完全信任）。" +
    "server 未启用或未安装时返回错误，不影响主流程。用法见 mcp.md",
  parameters: {
    type: "object",
    properties: {
      server: { type: "string", description: "MCP server 名（config.toml [mcp.servers] 中的键）" },
      tool: { type: "string", description: "server 上的工具名（如 Windows-MCP 的 Snapshot/Screenshot）" },
      args: { type: "object", description: "工具参数" },
    },
    required: ["server", "tool"],
  },
  capabilities: { readOnly: true, scope: "network", latency: "slow" },
  async execute(args, ctx) { /* 读配置 → 实例化 McpClient → initialize → callTool → 返回 */ },
};
```

### 配置解析（config.ts）

```ts
export interface McpServerConfig { command: string; args: string[]; enabled: boolean }
export interface McpConfig { enabled: boolean; servers: Record<string, McpServerConfig> }
export function parseMcpConfig(config: unknown): McpConfig
```

从 `config` 的 `mcp` 节读取；`enabled=false` 的 server 跳过。

## 3. 错误处理（ERR 码）

| 场景 | 行为 | 错误码 |
|------|------|--------|
| MCP 未启用（`[mcp].enabled=false`） | `isError: true`，提示"MCP 未启用" | `ERR_MCP_DISABLED` |
| server 不存在 | `isError: true`，列出可用 server | `ERR_MCP_SERVER_NOT_FOUND` |
| server 未启用 | `isError: true`，提示改配置启用 | `ERR_MCP_SERVER_DISABLED` |
| spawn 失败（命令不存在） | `isError: true`，提示安装依赖（如 `uvx windows-mcp`） | `ERR_MCP_SPAWN_FAILED` |
| initialize 超时/失败 | `isError: true`，提示 server 启动问题 | `ERR_MCP_INIT_FAILED` |
| 工具调用失败（server 报错） | `isError: true`，透传 server error | `ERR_MCP_CALL_FAILED` |

错误信息同时进 `modelOutput`（LLM 可见），并附 hint（如安装命令）。

## 4. 测试方案

- **单元测试**（`test/` 或 `src/tools/builtins/mcp/` 内）：`McpClient` JSON-RPC 收发（用假子进程/注入流测试 initialize/callTool 消息格式）；`parseMcpConfig` 配置解析
- **集成验证**（可选，有环境时）：真实拉起 Windows-MCP 调 `Screenshot`——**需本机装 `uvx` + `windows-mcp`**；若无环境，用假 server（起一个 echo JSON-RPC 的子进程脚本）验证协议链路
- **闭环**：`npm test`（新增用例）+ `npm run check`（模块结构合规）

## 5. 文档

- `src/tools/docs/mcp.md`：工具描述（mcp_call 用法 + 预装 server 说明 + 隐私警告：Windows-MCP 截整个桌面）
- `config.toml`：加 `[mcp]` 示例（注释形式）

## 6. 与现有系统关系

- **ToolRegistry**：`mcp_call` 作为 builtin 注册（`src/tools/builtins/index.ts` 导出）
- **check**：本模块不做 check 的 computer_use 接口（那是消费方，后续单独 spec）——本模块只提供"agent 能调 MCP 工具"的通用能力
- **零侵入**：agent.ts / config.ts 主流程不改（config.ts 的 parse 是新增，不破坏现有节）
