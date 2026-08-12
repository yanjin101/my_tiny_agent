# agent.md: helpers（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是跨模块复用的通用工具函数库（零业务依赖）。**当前为空模块骨架**——原唯一 helper `getProjectRoot`（project.ts）已归档（plan 36 死代码处置：零消费方，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`）。给开发本模块的 AI：先读本文件，再按 README 约定新增 helper。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: 无独立 spec——见 README
> 关联 README: src/helpers/README.md（外部认知——API/约定）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| 新增 helper（纯函数） | 无状态（App） | 纯函数：无内部状态，不跨调用保留数据；有状态需求放消费方模块 |

> 本模块只允许无状态纯函数——Scope 归属即"无 owned state"；需要跨调用状态的能力放消费方模块（Scope 自检句：状态应随所属 scope 销毁）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增通用辅助函数 → src/helpers/ 下新文件（先 `src/helpers/types.ts` 声明签名类型，再实现——类型单一事实源）
- 新增单模块内部辅助 → 该模块内（如 src/tools/helpers/ 归 tools 内部），不进 helpers（通用性分流）
- 复用已归档 helper（如 getProjectRoot）→ 从 `project_develop_docs/archive/2026-08-12-dead-code/` 取回，勿从零重写

> 接口签名以 `src/helpers/types.ts` 为单一事实源（当前仅 ProjectRootResolver，随 getProjectRoot 归档后暂无消费方）——本文件只写"往哪挂"，不重复签名。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 类型先于实现：新增 helper 先 `src/helpers/types.ts` 声明函数签名类型，再写实现（module-structure 硬规则）
2. 无状态纯函数：禁止模块级可变状态（let/Map/缓存/单例）——跨模块共享状态 = 隐式 App 级状态泄漏（Scope 原语）；有状态需求放消费方模块
3. 零业务依赖：只 import `node:` 标准库 + helpers 内部文件；禁止 import src/ 业务模块（基础层不依赖上层）
4. 通用性分流：跨模块复用、与具体业务无关的逻辑 → helpers；与单模块强相关的辅助 → 模块内部（如 src/tools/helpers/ 归 tools），不塞 helpers
5. 不硬编码路径：helpers 内不写盘符/用户主目录（no-user-path）；项目根解析类能力从 archive 取回 getProjectRoot（AGENTS.md 锚点向上查找），不重新发明

## 文档地图

- README: `src/helpers/README.md`（外部认知——API/约定）
- 审查专家: 暂无专属 reviewer（helpers 无独立 spec 决策表；纪律见本文件）
