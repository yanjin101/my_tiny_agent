# agent.md: workflow（workflow 编排层——模块 AI 开发指南，进模块先读）

> 创建日期: 2026-08-14 00:55
> 场景: 开发流程可执行化编排层——加载 workflow 声明（meta + 声明式步骤），确定性推进（委派 capability 服务 + 判据 + 分支路由），第一个实例 = develop 五步声明。**本文件可被 coder subagent 加载用于开发委托**（自包含指南，零上下文可独立开发）。
> 关联 spec: project_develop_docs/specs/modules/workflow.md（决策表/测试接缝——本文件引用不复制）
> 关联 README: src/workflow/README.md（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| workflow 声明目录 `workflows/*.md` | Workspace | 声明文件（frontmatter meta + body 步骤），新增 workflow 不改代码 |
| 执行结果落盘 `.mypi/workflow/` | Workspace | 每次 run 的结果 JSON + 进度 |
| 执行器/判据引擎/加载器 | App | 无状态纯函数，进程内不持有会话状态 |
| CLI 主逻辑（cli.ts/registry.ts） | App | 命令分发无状态，call 级执行 |

> 明细见 spec §Scope；本表是高稳定摘要（改 Scope 必须同步本表 + spec）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 workflow 实例 → `src/workflow/workflows/{name}.md`（声明文件，不改代码）
- 新增 CLI 命令 → `src/workflow/commands/{name}.ts` + `registry.ts` 注册（注册表分发，无 if 链）
- 新增判据类型 → `judge-engine.ts` 的 `StepJudge` 判别联合扩展（types.ts + 求值器同步）
- 委派统一走 capability 服务（`ctx.capabilities.delegate`——同进程 cordis ctx 装配）——**不 import capability 的 runtime/**，只 import services + types（进程内服务调用）；**能力断言同样经 `ctx.capabilities.load`（服务方法），不 import runtime/**（plan 45，模块级边界 check 强制——workflow 红线在 check.config.json；capability/runtime 子路径细分 check 拦不了，靠本纪律自觉）
- 任务实例注入（plan 45）→ `workflow-executor.ts` 的 `buildTaskContext`（--instance + step inputs 上下文块拼接，无模板引擎）；delegate 前断言在 executor 委派循环内（capability 存在 + judge 需 outputContract）
- step 类型分流（plan 48）→ `workflow-executor.ts` 委派循环内按 `step.type`（缺省 delegate）分流——self 纯门禁（跳过委派只跑 judge）/ delegate 委派 + 判据；shape 校验在 `workflow-loader.ts`（self 无 capability + judge 必填 / delegate capability 必填）
- 单步门禁（plan 49）→ `workflow-executor.ts` 的 `WorkflowExecutorOptions.singleStep`（跑完起始步即停不连锁）+ `commands/run.ts` 的 `--step` 接线（`{startStep, singleStep: true}`）——名字/路径形式统一 executor 直连
- 声明变量 {instance_file}（plan 50）→ `workflow-executor.ts` 的 `resolveInstanceFile`（判据/步骤 `{instance_file}` 替换为 --instance 路径；绑定检查：连锁模式全声明早报错，单步门禁 `--step` 只查将执行的那一步——审查 🟡-1 处置）；替换点 = file path / grep path / cmd command / task 文本（grep pattern 不替换）
- 判据绝对路径（plan 51）→ `judge-engine.ts` 的 file/grep 分支 `isAbsolute(path)` 判定（绝对直接用不 join / 相对 join）——`{instance_file}` 跨盘绝对路径正常判定；toJudgePath 变通已删除（executor 不再绝对→相对转换）

> 接口签名以 types.ts 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条）

1. **纯编排控制面**：workflow 只做委派 + 判据 + 路由，不直接执行业务（无 bash/fs 直接执行业务）；判据的 cmd 例外（只读检查命令）
2. **meta/body 分离**：frontmatter meta 只 shape 校验永不求值；body = 声明式步骤（非自由 JS——用户拍板）
3. **判据确定性优先**：能机器判的（file/grep/cmd）不用 judge；judge 仅覆盖确定性无法表达的动态判断（spec 质量等）
4. **fatal/null 二分**：声明校验/判据引擎异常 = 致命穿透（错误码）；步骤委派失败 = 走 fail 分支（retry/abort），不混为基础设施异常
5. **不 import capability 的 runtime/ / openhands-client / openhands-mcp**（模块边界 check 强制；workflow 只消费 capability 服务，方向单向）
6. **不实现 goal 集成**（后台/恢复/审批/整体超时是 goal 职责，workflow = 有界一次性委派）；不替换 develop-workflow skill（实例是知识源的可执行化投影）
7. types.ts 先行：先写类型再写实现（模块硬规则）
8. 新模块委托纪律：agent.md 是任务书，实现由 coder subagent 承担（主 agent 不亲自下场）
9. 执行结果落盘 `.mypi/workflow/`（Workspace 级），CLI 输出走 CLI Harness 标准（help --json + ERR_WORKFLOW_*）

## 文档地图

- spec: `project_develop_docs/specs/modules/workflow.md`（决策表/测试接缝）
- design: `project_develop_docs/designs/workflow.md`（终态 + 架构图 + 时序图 + types 定义）
- plan: `project_develop_docs/plans/43-workflow-orchestration.md`（分步执行）
- README: `src/workflow/README.md`（外部认知）
- 术语表: `project_develop_docs/specs/project/terminology.md`（workflow 词条）
- 重构蓝本: `project_develop_docs/research/2026-08-14-0009-deepseek-harness-workflow.md`（dsh workflow 模型）
- 执行底座: `src/capability/agent.md`（ctx.capabilities 服务 + runtime 委派）
