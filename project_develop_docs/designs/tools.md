# Tools 模块设计
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 design（入口文档，架构详述见 tool-system-v2 spec）

## 设计要点

- **类型安全 + 类型擦除双形态**：作者写 `Tool<A,O>`（类型安全），运行时统一为 `ToolDyn`（JSON-in/JSON-out），LLM 只见到擦除形式
- **流式输出**：`ToolStream` 支持增量输出，TUI 可实时渲染
- **能力声明**：`ToolCapabilities`（如 terminalOnly）驱动 UI 行为
- **内置工具集**：computation / network / data / filesystem / system，按领域分目录

## 目录

```
src/tools/
├── types/       ← tool/schema/capabilities/context/output 类型
├── registry.ts  ← ToolRegistry
├── builtins/    ← 内置工具
├── stream/      ← 流式辅助
├── harness/     ← 执行 harness
└── index.ts     ← public API
```

## 规格

`specs/modules/tool-system-v2.md`
