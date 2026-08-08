# Tools 模块实施计划
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 plan（入口文档，工具系统 v2 实施记录见 phase-2-tool-system-v2.md）

## 目标

实现工具系统 v2：类型安全 + 流式化 + 可扩展的工具框架。

## 步骤（已实施）

1. `types/` — Tool/ToolDyn/ToolSchema/ToolOutput/ToolCapabilities 类型
2. `registry.ts` — ToolRegistry
3. `builtins/` — 内置工具集（calculator/search/todo/memory-append/read/bash/edit/write/grep/find/ls）
4. `stream/` — terminalOnly / withProgress 流式辅助
5. 测试：`tools.test.ts`

## 详细记录

`plans/phase-2-tool-system-v2.md`

## 验证

- `npm test` 覆盖 registry/builtins/stream
- `npm run check` 通过
