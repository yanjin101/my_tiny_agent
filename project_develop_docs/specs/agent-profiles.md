# Agent Profiles 规格
> 创建日期: 2026-07-26 00:00
> 场景: 补配套 spec（入口文档，详细设计见 designs/agent-profiles.md）
> 说明: 本模块设计先行（design 于 2026-07-27 建立），spec 为补齐规范于 2026-07-31 补录；创建日期记为规格确立时间（早于 design），符合 spec→design→plan 时序

## 业务场景

mypi 需要按任务类型切换 Agent 行为：调研、写 spec、设计、实现、验证各需要不同的系统提示词与工具集。Agent Profiles 将"业务角色"与"能力模式"解耦——角色 YAML 声明 `mode` 名，本模块映射为工具白名单。

## 核心定义

- **ResolvedProfile** — 解析后的角色定义（name / systemPrompt / tools 白名单）
- **CapabilityMode** — 能力模式（read-only 等），每种模式对应一组工具，越窄越安全
- 数据源：`profiles/roles/*.yaml` + `profiles/base.yaml`

## 接口

- `loadProfile(name)` / `loadAllProfiles()` — YAML 加载解析
- `resolveProfile` — 模式 → 工具白名单展开
- 下游：~~`subagent-runtime` 用它过滤工具并创建 Agent~~（**已归档 2026-08-12，plan 36**——归 kimi 原生 Agent 工具 + module-dev agent）

## 详细文档

- 设计：`designs/agent-profiles.md`
- 角色定义：`profiles/README.md` + `profiles/roles/`
- 能力映射实现：`src/agent-profiles/capabilities.ts`
