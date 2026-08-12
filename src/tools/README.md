# tools

工具系统——mypi 的 Tool 抽象与注册表。

## 是什么

定义 `Tool` 接口（类型安全的执行入口）与 `ToolDyn`（运行时 JSON-in/JSON-out 形式），提供 `ToolRegistry` 注册表、流式输出辅助、以及内置工具集（计算/搜索/待办/记忆/文件/系统）。

## 目录

```
src/tools/
├── types/        ← 类型按职责拆分（tool/schema/capabilities/context/output）
├── types.ts      ← 类型桶（re-export，满足模块 types.ts 规范）
├── registry.ts   ← ToolRegistry
├── builtins/     ← 内置工具（calculator/search/todo/memory-append/filesystem/bash/mcp_call...）
│   └── mcp/      ← MCP 客户端（mcp_call 工具：JSON-RPC over stdio + 配置解析；**mcpCallTool 已实现未注册**，mcp-client.ts 被 screen-tools 复用——活）
├── stream/       ← 流式输出辅助（terminalOnly/withProgress）
├── helpers/      ← 工具辅助
├── docs/         ← 工具描述文档
└── index.ts      ← public API
```

## 关键概念

- `Tool<A, O>` — 工具作者实现的泛型接口，类型安全
- `ToolDyn` — 运行时类型擦除形式，框架自动生成
- `ToolRegistry` — 注册/查询/过滤（subagent 用它做工具白名单过滤）
