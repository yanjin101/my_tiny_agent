# Spec: tools（ToolRegistry + 内置工具集）

> 创建日期: 2026-08-15 15:30
> 场景: 2026-08-10 模块名规则上线时登记为存量（无独立 spec，内容由 tool-system-v2.md 覆盖）。2026-08-15 用户拍板"补简单 spec 做解释说明，执行模块 README"——补本文件使模块名有 spec 定义（暂行方式减少 check warning）。

## 业务场景

工具系统——mypi 的 Tool 抽象与注册表：定义 `Tool` 接口（类型安全的执行入口）与 `ToolDyn`（运行时 JSON-in/JSON-out 形式），提供 `ToolRegistry` 注册表、流式输出辅助、以及内置工具集（计算/搜索/待办/记忆/文件/系统）。

## 功能范围

- `Tool` 接口 + `ToolDyn`（JSON-in/JSON-out 运行时形态）
- `ToolRegistry` 注册表（工具注册/查找/调用）
- 内置工具集（12 个：state/memory 工具工厂注入句柄等）

### 什么不做

- 不做 MCP 工具面管理（工具面形态归 openhands-tools 等消费方模块）
- 工具语义细节以 README + tool-system-v2.md 为准

## 核心决策

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| Tool 抽象 | `Tool`（类型安全）+ `ToolDyn`（运行时 JSON 形态）双形式 | 静态调用 + 运行时动态兼容 | README「是什么」 |
| 注册表 | `ToolRegistry` 统一注册/查找 | 工具系统单一入口 | README「是什么」 |

## 测试接缝

核心测试在 `src/test/`（run-all 聚合）——本模块为存量，详细测试见模块 README。

## 接口定义 / 详细文档

详见模块 README：`src/tools/README.md`（外部认知）+ `src/tools/agent.md`（内部开发指南）+ `project_develop_docs/specs/modules/tool-system-v2.md`（工具系统 v2 规格覆盖）。

## 成功标准

- [x] 模块名在 spec 有用户讨论的定义（2026-08-15 补 spec 拍板）
- [x] spec 指向模块 README（详细文档单一事实源在 README/tool-system-v2，本文件为解释说明）
