# devlog: agent-profiles（模块过程记忆——决策/坑/演进/未决）

> 本文件是 agent-profiles 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **消费方缺位（待接线）**：唯一消费方 `src/subagent-runtime/` 已归档（plan 36 死代码处置）——本模块当前无生产消费方。未来接线方（new Agent / Agent tool 实例化）只 import 类型/API（实例化权在消费方，本模块零 agent 生命周期管理）。

## 决策记录

- **角色与 Capability 解耦（metadata 先于代码）**：角色 YAML 只声明 `mode` 名（extends: base），不列举工具——加角色改 YAML 不改代码（`src/profiles/roles/`）。
- **零外部依赖**：YAML 解析器内置（loader.ts parseYaml），不引 js-yaml 等 npm 包——可移植性。
- **只加载不创建**：本模块只产出数据（ResolvedProfile），实例化 Agent 的权力在消费方。
- **环境实情映射**：CAPABILITY_TO_SUBAGENT（factory.ts）是当前环境（kimi-code）的实情映射，非全局真理——换环境改 factory.ts。
- **加载无缓存**：findProfile/loadAllProfiles 每次全量重读磁盘，无跨调用缓存（App 级无持久状态）。

## 坑记录

（暂无/待补充——未从现有材料提炼到本模块专属坑；模块自身纪律见 agent.md 开发纪律 1~12）

## 演进里程碑

- **2026-08-12（plan 36）**：唯一消费方 subagent-runtime 归档 → 本模块转为"待接线"状态
- **2026-08-10**：agent.md 创建（agent-md rollout，plan 17/18 批次）
- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植（`src/profiles/` YAML + 解析/路由逻辑，角色/能力映射）
