# agent.md: develop-service（开发流程 cordis 服务插件——模块 AI 开发指南，进模块先读）

> 创建日期: 2026-08-14 05:10
> 场景: 把开发流程（orient/design/implement/test/verify 五步）从"CLI 工具 + 声明数据"升级为 cordis 服务插件——DevelopService（Service 子类）提供可注入服务入口，复用 workflow-executor 编排 + capability 委派，CLI 薄壳装配。**本文件可被 coder subagent 加载用于开发委托**（自包含指南，零上下文可独立开发）。
> 关联 spec: project_develop_docs/specs/modules/develop-service.md（决策表/测试接缝——本文件引用不复制）
> 关联 README: src/develop-service/README.md（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| DevelopService（ctx.develop） | App | cordis Service（ctx 管理生命周期），进程内无状态持有——薄服务壳，不持有会话状态 |
| 执行结果落盘 `.mypi/workflow/` | Workspace | executor 既有行为（本模块透传，不新落盘） |
| 复用依赖（executor/loader/capability 服务） | App | 进程内复用，不重写 |

> 明细见 spec §Scope；本表是高稳定摘要（改 Scope 必须同步本表 + spec）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 develop 业务方法 → `src/develop-service/services/develop.ts`（DevelopService 子类加方法）
- 新增插件消费方 → 进程内 `ctx.plugin(DevelopService)` + `ctx.develop.xxx()`（cordis ctx 装配）
- **复用边界**：编排/注入/判据/路由 = workflow-executor（executeWorkflow）；声明加载 = workflow-loader（loadWorkflow/listWorkflows）；委派 = capability 服务（ctx.capabilities.delegate）——本模块只装配 + 暴露方法 + 类型收窄，**不重写任何编排逻辑**（plan 44 死代码教训）

> 接口签名以 types.ts 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条）

1. **薄服务壳（零重复实现）**：DevelopService = 装配依赖 + 暴露 run/stage/listWorkflows + 类型收窄——不 import workflow 的 executor 实现细节（只 import services + types），不重写编排/判据/路由
2. **依赖方向单向**：develop-service → workflow → capability（业务服务层 → 编排层 → 委派底座）；不 import workflow/capability 的 runtime/（模块边界 check 强制）
3. **cordis 三形态**：Service 子类 + `super(ctx,'develop')` + `declare module "@deepseek-ai/cordis"` 类型合并（service-plugin 模板形态）
4. **复用注入 seam**：delegate/evaluate/loadCapability 测试替身经 DevelopRunOptions 透传 executor——测试不真实调 kimi（与 capability/workflow 测试同模式）
5. **CLI 命令面不变**：只改装配方式（ctx.plugin 两插件），run/list/help 参数契约零变化（cli-contract check 保障）
6. 不实现 goal 集成 / 后台长跑 / 审批（workflow = 有界一次性委派，goal 属 openhands-client）
7. types.ts 先行：先写类型再写实现（模块硬规则）
8. 新模块委托纪律：agent.md 是任务书，实现由 coder subagent 承担（主 agent 不亲自下场）
9. 错误码 ERR_DEVELOP_*（CLI Harness 标准）；避免硬编码路径

## 文档地图

- spec: `project_develop_docs/specs/modules/develop-service.md`（决策表/测试接缝）
- design: `project_develop_docs/designs/develop-service.md`（终态 + 架构图 + types 定义）
- plan: `project_develop_docs/plans/46-develop-service-cordis-plugin.md`（分步执行）
- README: `src/develop-service/README.md`（外部认知）
- 术语表: `project_develop_docs/specs/project/terminology.md`（develop-service 词条）
- 复用参考: `src/workflow/agent.md`（executor/loader/judge 能力）+ `src/capability/agent.md`（ctx.capabilities 服务）
- 模板参考: `src/capability/templates/service-plugin.ts`（Service 子类模板——本模块是它的第一个真实消费实例）
