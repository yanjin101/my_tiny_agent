# agent.md: subagent-runtime（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是三层结构（agent-profiles 产出 ResolvedProfile → 本模块执行）的执行层——接收 ResolvedProfile + 任务，创建一次性 Agent 实例执行并返回结果。给开发本模块的 AI：先读本文件，再读 spec。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/subagent-runtime.md`（业务场景/约束/成功标准——本文件引用不复制）
> 关联 README: `src/subagent-runtime/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| Agent 实例（index.ts 内） | 实例级（一次性） | 每次 executeSubagent 新建、run 完即弃，不保持会话不持久化 |
| 过滤 ToolRegistry | 实例级（一次性） | 每次调用从全局 registry 拷贝 profile.tools 白名单，物理隔离 |
| LLM 配置（config.ts） | App（只读） | loadConfig + getActiveLLMConfig 每次现取，无缓存 |
| ResolvedProfile | 上层传入（不持有） | agent-profiles 模块加载后传入，本模块不加载不判定 |

> 模块整体无状态：无模块级变量/Map（销毁即零残留）。明细见 spec §约束 + design §设计要点；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**执行入口** → `index.ts` 导出函数（executeSubagent / executeSubagents 并排挂，签名见 types.ts）
- 新增**入参/返回类型** → `types.ts`（SubagentResult / SubagentTask）
- 新增**工具** → 不改本模块——过滤是内置行为，新工具在 ToolRegistry 注册后自动可被白名单放行
- 当前无仓库内消费方（AI Agent 经 kimi-code Agent tool 调用；`src/test/run-all.ts` 仅跑测试）

> 接口签名以 `types.ts` 为单一事实源（spec §接口 为历史版本 SubagentSpec 形态，已过时——以代码为准）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 工具过滤必须新建过滤 ToolRegistry，禁止改传入的全局 registry（白名单物理隔离，防越界）
2. 无 API Key / run 抛异常 → 返回 `error` 字段不抛异常（仅 executeSubagents 入参长度校验可抛错）——勿改此语义
3. executeSubagents 先校验 profiles/tasks 长度一致，不一致抛错且信息带两侧长度
4. rounds 返回 maxRounds 上限——Agent.run 不暴露实际轮数（返回 string），禁止伪造实际轮数
5. 每次调用新建 Agent 实例、执行完即弃——不缓存/不复用/不持久化（spec 约束）
6. run 异常保留根因信息（err.message / String(err)），不吞错
7. 不依赖 kimi-code——只使用 `src/agent.ts` 的 Agent 类 + ToolRegistry
8. 改动必须同步 `src/subagent-runtime/subagent-runtime.test.ts`（工具过滤 + 长度校验用例已有）

## 文档地图

- spec: `project_develop_docs/specs/modules/subagent-runtime.md`（业务场景/约束/成功标准；§接口 已过时，以 types.ts 为准）
- design: `project_develop_docs/designs/subagent-runtime.md`（设计要点：一次性实例/工具过滤/错误不抛/并行）
- README: `src/subagent-runtime/README.md`（外部认知）
- 测试: `src/subagent-runtime/subagent-runtime.test.ts`（工具过滤 + 参数校验）
- 审查专家: 无独立 reviewer（spec 即契约）
