# Tools 模块规格
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 spec（入口文档，详细规格见 specs/modules/tool-system-v2.md）

## 业务场景

Agent 需要通过工具与环境交互（计算/搜索/文件/系统）。工具系统定义统一的 Tool 抽象：类型安全的开发接口（`Tool<A, O>`）+ 运行时 JSON-in/JSON-out 形式（`ToolDyn`），配注册表与内置工具集。

## 核心定义

- **`Tool<A, O>`** — 工具作者实现的泛型接口（name/description/parameters/execute）
- **`ToolDyn`** — 类型擦除的运行时形式，框架自动从 Tool 生成
- **`ToolRegistry`** — 注册/查询/列表；subagent 用它做工具白名单过滤
- **ToolOutput** — 类型化输出（data + isError + modelOutput）

## 详细文档

- 完整规格：`specs/modules/tool-system-v2.md`
- 设计参考：`designs/mirror/src.md`
