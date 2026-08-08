# MCP 客户端模块规格

> 创建日期: 2026-08-03 09:20
> 场景: check 需要 computer_use 调用接口（视觉检测能力），经研究确认行业最佳实践是"MCP server 扩展接入"（codex/Claude Code/OpenHands 均如此）；mypi 目前无 MCP 客户端支持。目标：做 mypi 通用 MCP 客户端（MVP 极简），出厂预装 Windows-MCP + browser-use 两个第三方 MCP server，作为视觉检测/浏览器能力的可选增强通道。
> 状态: 草稿

## 业务场景

mypi 需要调用第三方 MCP server 的能力（如 Windows-MCP 的桌面截图/UI 检测、browser-use 的浏览器操作）——作为 agent 的可选工具通道，与确定性 check 逻辑解耦。MCP 生态尚不成熟，MVP 只需能用预装的两个 server，不做过度通用化。

## 约束

- **MVP 极简**：只支持 stdio 传输（预装的两个 server 都是 stdio）；只支持 `tools/list` + `tools/call`；不做 OAuth/流式/资源/提示/多 server 管理面
- **不引重依赖**：优先官方 `@modelcontextprotocol/sdk` 轻量子集（Client + StdioClientTransport），不手写 JSON-RPC 协议细节
- **预装 ≠ 依赖**：核心 agent 逻辑不依赖 MCP；MCP server 不可用时工具报错/降级，不影响主流程
- **实现可换**：MCP server 通过配置声明（command/args/env），换 server 只改配置
- **运行环境**：Windows（Git Bash），node v24
- **隐私边界**：Windows-MCP 截图捕获整个桌面，工具描述需标注

## 接口定义

### 配置（config.toml 新增 `[mcp]` 节）

```toml
[mcp]
enabled = true

# 预装 MCP server（出厂默认应用，可禁用/可换）
[mcp.servers.windows]
command = "uvx"
args = ["windows-mcp", "serve"]
enabled = true

[mcp.servers.browser]
command = "uvx"
args = ["browser-use", "--mcp"]
enabled = false  # 可选，按需启用
```

### 工具暴露（注册到 ToolRegistry）

**`mcp_call` 通用工具**：按 server 名 + 工具名调用任意 MCP 工具。

```
mcp_call({ server: "windows", tool: "Snapshot", args: { use_vision: true } })
  → { data: "截图/UI 树结果", isError: false }
```

- server 不存在 / server 未启用 → `isError: true`（降级，不阻断）
- MCP 工具不可用（server 未安装）→ 明确错误信息（如"未找到 server，请检查 windows-mcp 是否安装"）

### 内部结构

```
src/tools/builtins/mcp/
├── types.ts          ← MCP 工具参数类型（server 名/tool 名/args）
├── mcp-client.ts     ← 轻量 MCP 客户端封装（基于官方 SDK：初始化/connect/listTools/callTool）
├── mcp-call.ts       ← mcp_call 工具实现（Tool<MCPCallArgs>）
├── config.ts         ← 读 config.toml [mcp] 节，解析 server 声明
└── index.ts          ← 导出 mcpCallTool
```

## 成功标准

1. `config.toml` 声明 `[mcp.servers.windows]`（`uvx windows-mcp serve`），mypi 启动后注册 `mcp_call` 工具
2. `mcp_call({ server: "windows", tool: "Screenshot" })` 能拉起 Windows-MCP 并返回截图结果（含 UI 摘要）
3. server 未安装/未启用时，`mcp_call` 返回明确错误（`isError: true`），不影响 agent 主流程
4. `mcp_call` 支持 browser-use server 切换（改配置即换 server）
5. 工具描述标注"概率性/可选通道，结果不可完全信任"
6. `npm run check` + `npm test` 通过

## 功能范围

- **Phase 1（MVP）**：`mcp_call` 通用工具 + stdio 客户端 + `[mcp]` 配置 + Windows-MCP 预装
- **Phase 2（完善）**：browser-use 预装启用、工具 schema 动态注入（listTools 结果自动转 Tool 描述）
- **NOT in scope**：OAuth 认证、流式输出、多 server 并发管理、MCP server 资源/提示协议、check 的 computer_use 接口（本 spec 只做 MCP 客户端本身）
