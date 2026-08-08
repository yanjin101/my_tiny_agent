# Design: CLI Harness 模块
> 创建日期: 2026-07-23 00:00
> 场景: 设计 CLI Harness 标准

## 业务场景

mypi 的工具系统需要支持外部 CLI 作为扩展工具。问题是：每个 CLI 的接口格式不同，不能统一调用。

CLI Harness 定义一套标准，任何合规的 CLI 都可以被 mypi 自动发现和调用，不需要为每个 CLI 写适配器。

## 架构

```
调用流程：

1. scanner 调用 teach help --json       ← 发现
2. 返回命令列表和参数 Schema             ← 自描述
3. bridge 为每个命令生成 Tool<A,O>       ← 适配
4. Agent function calling 时调用对应命令  ← 执行
5. stdout JSON 解析后返回 Agent          ← 输出
```

## 核心类型

```typescript
ToolCLI { name, path, baseDir, commands: CLICommand[] }
CLICommand { name, description, params?: Record<string, ParamSchema> }
CLIResponse { status: "ok"|"error", data?, code?, message? }
```

## 边界

| 模块职责 | 不属于本模块 |
|---------|-------------|
| 定义 CLI 接口标准 | 工具调用上下文（ctx） |
| 扫描和发现 CLI | 权限校验 |
| 适配为 Tool<A,O> | 参数校验细节 |
| 调用 CLI 子进程 | 流式输出 |

## 为什么不做成 MCP

MCP 提供细粒度的 tool 接口，适合远程服务。CLI Harness 面向本地高频调用，不需要 MCP 的架构开销。

## 参考

CLI-Anything（HKUDS, 46k★）的 JSON-in/JSON-out 设计理念。
