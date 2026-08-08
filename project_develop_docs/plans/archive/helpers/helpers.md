# Helpers 模块实施计划
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 plan（helpers 模块开发记录）

## 目标

建立通用辅助函数收拢点：类型先行 + 实现 + 登记。

## 步骤（已实施）

1. `types.ts` — ProjectRootResolver 类型
2. `project.ts` — getProjectRoot 实现（向上探测 AGENTS.md）
3. README.md — 模块约定登记

## 验证

- `npm run check` 通过（模块结构完整）
- 使用方 memory-append 正常
