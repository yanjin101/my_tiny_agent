# devlog: helpers（模块过程记忆——决策/坑/演进/未决）

> 本文件是 helpers 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **空模块骨架（待新增）**：原唯一 helper `getProjectRoot`（project.ts）已归档（plan 36）——新增通用 helper 时先 `src/helpers/types.ts` 声明签名类型，再写实现（module-structure 硬规则）。

## 决策记录

- **无状态纯函数限定**：只允许纯函数（无内部状态、不跨调用保留数据）——跨模块共享状态 = 隐式 App 级状态泄漏（Scope 原语）；有状态需求放消费方模块。
- **通用性分流**：跨模块复用、与具体业务无关 → helpers；与单模块强相关的辅助 → 模块内部（如 `src/tools/helpers/` 归 tools），不塞 helpers。
- **getProjectRoot 归档不复用**（plan 36）：plan 03 改 `process.cwd()` 后零消费方——项目根解析类能力从 archive 取回（AGENTS.md 锚点向上查找），不重新发明。
- **零业务依赖**：只 import `node:` 标准库 + helpers 内部文件；禁止 import src/ 业务模块（基础层不依赖上层）。

## 坑记录

- **坑：helper 被单一消费方弃用后成死代码**（getProjectRoot → plan 36 归档）：plan 03 将消费方改为 `process.cwd()` 后零引用，实现+类型残留至死代码审查才清。预防：helper 归属前确认通用性（多消费方），单点消费方的工具函数先进消费方模块内部。

## 演进里程碑

- **2026-08-12（plan 36）**：getProjectRoot 归档（`project_develop_docs/archive/2026-08-12-dead-code/`）→ 本模块成空骨架
- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植（project.ts getProjectRoot）
