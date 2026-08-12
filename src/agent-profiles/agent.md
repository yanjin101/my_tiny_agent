# agent.md: agent-profiles（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是 Agent Profile 路由系统——角色（业务）与 Capability（能力）解耦：加载 `src/profiles/` YAML 元数据，解析为 ResolvedProfile（systemPrompt + 工具白名单）。给开发本模块的 AI：先读本文件，再读 spec。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/profile-metadata.md`（数据层规格——本文件引用不复制）
> 关联 README: `src/agent-profiles/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| 映射表 CAPABILITY_TOOLS / CAPABILITY_TO_SUBAGENT（capabilities.ts / factory.ts） | App | 模块级常量（进程内静态，无可变状态）；capability 名是跨层契约 |
| YAML 元数据 `src/profiles/base.yaml` + `src/profiles/roles/` | Workspace | 角色数据文件——metadata 先于代码，加角色改 YAML 不改代码 |
| ResolvedProfile / SubagentSpec（loader/factory 产出） | App（无状态瞬时） | 每次调用重读重解析、无缓存，用完即弃——本模块零持久状态 |

> 明细见 spec + `project_develop_docs/designs/agent-profiles.md` §架构；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**角色** → `src/profiles/roles/` 下新建 YAML（extends: base 继承通用约束——metadata 先于代码）
- 新增 **CapabilityMode** → `types.ts` 联合 + `capabilities.ts` CAPABILITY_TOOLS 两处同步
- 新增 **capability→实例化映射** → `factory.ts` CAPABILITY_TO_SUBAGENT（当前环境实情，换环境改这里）
- 新增**解析字段** → `types.ts` RawRole + `loader.ts` toRawRole/resolveRole（校验 + base 合并同步）
- 新增**公开 API** → `index.ts` 重导出（types/capabilities/loader/factory）
- 消费方（未来接线方——subagent-runtime 已归档（plan 36））只 import 类型/API——实例化权在消费方，本模块零 agent 生命周期管理

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 零外部依赖：YAML 解析器内置（loader.ts parseYaml），不引 js-yaml 等 npm 包
2. YAML 是唯一数据源：角色定义只写 `src/profiles/` YAML，不读 DB/env
3. 只加载不创建：本模块只产出数据，不实例化 Agent——实例化权在消费方（new Agent / Agent tool）
4. metadata 先于代码：加角色 → 新建 roles/ YAML（声明 extends: base），不改代码
5. 新增 CapabilityMode → types.ts + CAPABILITY_TOOLS + CAPABILITY_TO_SUBAGENT 三处同步（漏改 = 契约不一致）
6. capability 越窄越安全：新角色选最小够用的模式（read-only 最窄、full 全开）
7. 白名单防改：getToolsForCapability 返回展开副本（[...]）——勿返回 CAPABILITY_TOOLS 原引用
8. CAPABILITY_TO_SUBAGENT 是当前环境（kimi-code）实情映射，非全局真理——换环境改 factory.ts
9. 错误分级：单角色文件解析失败收集进 result.errors（不整体抛）；toRawRole 必填字段/invalid capability 抛错
10. 加载无缓存：findProfile/loadAllProfiles 每次全量重读磁盘——勿假设跨调用缓存
11. profiles 目录用 import.meta.dirname 相对定位（loader.ts PROFILES_DIR），不硬编码绝对路径（no-user-path）
12. 角色名/capability 是测试契约：改 researcher/implementer/verifier 的角色名或 capability 会挂 agent-profiles.test.ts 断言

## 文档地图

- spec: `project_develop_docs/specs/modules/profile-metadata.md`（数据层规格：约束/格式/接口）
- spec（入口）: `project_develop_docs/specs/agent-profiles.md`（业务场景/核心定义）
- design: `project_develop_docs/designs/agent-profiles.md`（架构/数据流/设计原则）
- README: `src/agent-profiles/README.md`（外部认知）+ `src/profiles/README.md`（角色定义格式）
- 测试: `src/agent-profiles/agent-profiles.test.ts`（capabilities/loader/factory 全覆盖）
