# Helpers 模块规格
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 spec（helpers 模块规格说明）

## 业务场景

多个模块需要共享与业务无关的工具函数（如定位项目根）。为避免重复实现，统一收拢到 helpers。

## 核心定义

- **`ProjectRootResolver`** — `(cwd?) => string | null`，从 cwd 向上查找含 `AGENTS.md` 的目录

## 接口

- ~~`getProjectRoot(cwd?)` — 项目根解析；找不到返回 null~~（**已归档 plan 36**——零消费方，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`；本项目用 `process.cwd()`）

## 使用方

- ~~`src/tools/builtins/data/memory-append.ts`（记忆写入前定位项目根）~~（**不实**——死代码审查确认 memory-append 实际不用，plan 36 删除）

## 约定

- 与具体业务无关的辅助函数放这里（先 `types.ts` 声明类型）
- 与模块强相关的逻辑放对应模块内部，不放 helpers
