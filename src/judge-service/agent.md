# agent.md: judge-service（judge 验证 cordis 服务插件——模块 AI 开发指南，进模块先读）

> 创建日期: 2026-08-14 07:20
> 场景: 把"验证裁决"（judge：委派验证 capability 做 LLM 裁决 + 二次解析裁决 JSON {ok, reason}）从 judge-engine 内联逻辑包成 JudgeService 服务插件，judge-engine 的 judge 分支改调服务（单一实现消内联）。**本文件可被 coder subagent 加载用于开发委托**（自包含指南，零上下文可独立开发）。
> 关联 spec: project_develop_docs/specs/modules/judge-service.md（决策表/测试接缝——本文件引用不复制）
> 关联 README: src/judge-service/README.md（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| JudgeService（ctx.judge） | App | cordis Service（ctx 管理生命周期），进程内无状态持有——薄服务壳，不持有会话状态 |
| 委派结果（delegate 产出） | 无 | 即取即用，不落盘（裁决结论返回调用方，不持久化） |
| 复用依赖（judge-engine parseJudgeVerdict / capability 服务） | App | 进程内复用，不重写 |

> 明细见 spec §Scope；本表是高稳定摘要（改 Scope 必须同步本表 + spec）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 judge 业务方法 → `src/judge-service/services/judge.ts`（JudgeService 子类加方法）
- 新增插件消费方 → 进程内 `ctx.plugin(JudgeService)` + `ctx.judge.judge()`（cordis ctx 装配）
- **复用边界**：裁决解析 = judge-engine 的 `parseJudgeVerdict`（导出复用——不重写）；委派 = capability 服务（ctx.capabilities.delegate）——本模块只装配 + 委派 + 裁决解析，**不重写任何解析逻辑**（plan 44 死代码教训）
- **judge-engine 改调**：judge-engine 的 judge 分支改调 `ctx.judge.judge()`（单一实现消内联）——本模块是 judge 判据的唯一实现路径

> 接口签名以 types.ts 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条）

1. **薄服务壳（零重复实现）**：JudgeService = 装配依赖 + 委派 + 裁决解析（复用 parseJudgeVerdict）——不 import workflow 的 executor 实现细节（只 import services + types），不重写解析逻辑
2. **依赖方向单向**：judge-service → workflow → capability（验证服务层 → 编排层 → 委派底座）；不 import workflow/capability 的 runtime/（模块边界 check 强制）
3. **cordis 三形态**：Service 子类 + `super(ctx,'judge')` + `declare module "@deepseek-ai/cordis"` 类型合并（service-plugin 模板形态）
4. **复用注入 seam**：delegate/judgeService 测试替身经 options 透传——测试不真实调 kimi（与 capability/workflow/develop-service 测试同模式）
5. **语义零变化**：judge 判据外部行为（委派通道失败 = fail 非异常 / 契约破坏 = fatal throw）在改调前后完全一致——存量 judge 判据测试（pass/fenced/fail/err 四路径）回归保障
6. 不实现 goal 集成 / 后台长跑 / 审批
7. types.ts 先行：先写类型再写实现（模块硬规则）
8. 新模块委托纪律：agent.md 是任务书，实现由 coder subagent 承担（主 agent 不亲自下场）
9. 错误码 ERR_JUDGE_*（CLI Harness 标准）；避免硬编码路径

## 文档地图

- spec: `project_develop_docs/specs/modules/judge-service.md`（决策表/测试接缝）
- design: `project_develop_docs/designs/judge-service.md`（终态 + 架构图 + types 定义）
- plan: `project_develop_docs/plans/47-judge-service-cordis-plugin.md`（分步执行）
- README: `src/judge-service/README.md`（外部认知）
- 术语表: `project_develop_docs/specs/project/terminology.md`（judge-service 词条 + judge 语义）
- 复用参考: `src/workflow/judge-engine.ts`（parseJudgeVerdict + judge 分支改调点）+ `src/develop-service/agent.md`（薄服务壳模式——本模块对齐）
- 模板参考: `src/capability/templates/service-plugin.ts`（Service 子类模板——第三个真实消费实例）
