# agent.md: capability（capability 模块——cordis 插件化，AI-native 开发范式）

> 创建日期: 2026-08-14 02:10
> 场景: capability = 依赖 cordis 的独立模块——对外 ctx.capabilities 服务（list/load/delegate），runtime/ 子模块容纳原本地委派网关模块迁入的 capability-loader/KimiProvider（agent runtime 依赖），templates/ 插件骨架模板给 coder 复制填业务。**本文件可被 coder subagent 加载用于开发委托**。
> 关联 spec: project_develop_docs/specs/modules/capability.md（决策表/测试接缝——本文件引用不复制）
> 关联 README: src/capability/README.md（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| capability 声明目录 `runtime/capabilities/*.md` | Workspace | 声明文件（kimi Agent 文件格式超集），新增 profile 不改代码 |
| 委派结果落盘 `.mypi/capability/` | Workspace | 每次 delegate 的结论 JSON + 原始输出 |
| CapabilitiesService（ctx.capabilities） | App | cordis Service（cordis ctx 管理生命周期），进程内无状态持有 |
| runtime/（capability-loader + KimiProvider） | App | 无状态纯函数 + spawn kimi 进程，进程内不持有会话状态 |

> 明细见 spec §Scope；本表是高稳定摘要（改 Scope 必须同步本表 + spec）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 capability profile → `src/capability/runtime/capabilities/{name}.md`（声明文件，不改代码）——现有 profile：`coder.md`（开发 agent，写代码）+ `verifier.md`（验证裁决 agent，只读——judge 判据 `judge: judge: verifier` 委派目标，plan 50）
- 新增 cordis 服务 → `src/capability/services/{name}.ts`（Service 子类）+ `index.ts` apply 注册
- 新增插件模板 → `src/capability/templates/{name}.ts`（coder 复制源）
- 新增 agent runtime 后端（如 agent-core）→ `runtime/` 实现 `DelegationProvider` seam（换 Provider = 换执行世界）

> 接口签名以 types.ts 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条）

1. capability = 依赖 cordis 的独立模块——`apply(ctx)` 注册服务，`Service` 子类 + `super(ctx,'capabilities')`，`declare module` 类型合并（cordis-tutorial 三形态）
2. runtime/ = 原本地委派网关模块迁入——capability-loader + KimiProvider 原样保留（agent runtime 依赖），**不再有独立 CLI**（workflow 进程内消费）
3. 委派 = spawn `kimi --agent-file <decl> -p "<task>"`（--agent-file 在 -p 前，探针实测；cwd 走 spawn 选项）
4. 工具面白名单靠 kimi 官方双重强制检查（模型可见 + 执行前强制）——不靠提示词软约束
5. 不 import workflow / openhands-client / openhands-mcp / agent-server（模块边界 check 强制；workflow → capability 允许，方向单向）
6. 不实现 goal 集成、不重构 workflow 编排逻辑（只消费 delegate 通道）
7. types.ts 先行：先写类型再写实现（模块硬规则）
8. 模板即约束：插件骨架模板让 coder"只能这么写"——模板头部写 scope 纪律（状态按身份归 App/Session/Agent，只注入自己 scope 或祖先，对齐 align.md）
9. 新模块委托纪律：agent.md 是任务书，实现由 coder subagent 承担（主 agent 不亲自下场）
10. CLI 输出走 CLI Harness 标准（如保留任何 CLI 入口）；错误码 ERR_CAPABILITY_*（原 GATEWAY_* 重命名）

## 文档地图

- spec: `project_develop_docs/specs/modules/capability.md`（决策表/测试接缝）
- design: `project_develop_docs/designs/capability.md`（终态 + 架构图 + 迁移映射）
- plan: `project_develop_docs/plans/44-capability-module.md`（分步执行）
- README: `src/capability/README.md`（外部认知）
- 术语表: `project_develop_docs/specs/project/terminology.md`（capability/cordis 词条）
- 参考源: kimi-code `agent-core-dev/align.md`（DI×Scope 模板）+ dsh `docs/cordis-tutorial/`（插件模板，研究源码区）
- 迁移来源: 原本地委派网关模块（已迁入 `src/capability/runtime/`，原 spec/design 归档见 `project_develop_docs/specs/modules/archive/` + `project_develop_docs/designs/archive/`）
