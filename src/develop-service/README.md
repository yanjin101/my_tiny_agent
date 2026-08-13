# develop-service — 开发流程 cordis 服务插件（AI-native 开发范式）

> 创建日期: 2026-08-14 05:20
> 场景: 把开发流程（orient/design/implement/test/verify 五步）从"CLI 工具 + 声明数据"升级为 cordis 服务插件——DevelopService（Service 子类）提供可注入服务入口，复用 workflow-executor 编排 + capability 委派，CLI 薄壳装配。外部主体对模块的认知（内部自我认知见 `agent.md`，过程记忆见 `devlog.md`）。

## 定位（一句话）

开发流程的 cordis 服务插件：`apply(ctx)` 注册 `ctx.develop` 服务（run 执行开发流程 / stage 单步推进 / listWorkflows），内部复用 workflow-executor 编排 + capability 委派，消费方同进程 `ctx.plugin(DevelopService)` 即用——开发流程成为 cordis 插件生态的正式成员（对齐 AI-native 范式：插件化替代 kimi 原生 agent 工具做 coder 委派）。

## 领域设计（placement tree）

- `domain: develop-service（App 级服务，无状态持有）`
- `serves`：workflow CLI（接入方式 = 进程内 ctx.plugin 装配——主 agent bash 调 CLI → CLI 装配本插件 + capability 插件）；未来主 agent 进程内装配
- `exposes`：
  - `apply(ctx)` — 注册 ctx.develop（cordis Service）
  - `ctx.develop.run(opts)` — 执行开发流程（workflow 名缺省 develop；复用 workflow-executor 编排/注入/判据/路由 + capability 委派）
  - `ctx.develop.stage(opts)` — 单步推进（startStep 透传，之前步骤标 skipped）
  - `ctx.develop.listWorkflows()` — 列出 workflows/ 声明的 workflow（复用 workflow-loader）
- `depends`：@deepseek-ai/cordis、workflow 模块（import services + types——executor/loader 复用）、capability 服务（ctx.capabilities.delegate 经 executor 默认路径）；**不 import** workflow/capability 的 runtime/（模块边界 check 强制）

## 暴露端点白名单（服务方法）

| 方法 | 形态 | 参数 | 说明 |
|------|------|------|------|
| `ctx.develop.run(opts)` | cordis 服务方法 | `{workflow?, instance?, timeoutMs?, cwd?, workflowDir?, delegate?, evaluate?, loadCapability?, log?}` | 执行开发流程（workflow 名缺省 develop）——复用 workflow-executor；返回 WorkflowResult |
| `ctx.develop.stage(opts)` | cordis 服务方法 | `DevelopRunOptions & {step}` | 单步推进（startStep 透传——之前步骤标 skipped） |
| `ctx.develop.listWorkflows()` | cordis 服务方法 | 无 | 列出 workflows/ 声明的 workflow（复用 workflow-loader.listWorkflows） |

> 未知 workflow 名 → run 返回 error（ERR_DEVELOP_UNKNOWN_WORKFLOW，CLI 层归一化为 ERR_WORKFLOW_UNKNOWN_WORKFLOW）。**裸能力 wrap**：workflow 声明路径由 loader 内部定位（workflowDir 注入），不暴露裸文件路径参数。

## 复用边界（零重复实现——plan 44 死代码教训）

- **编排/注入/判据/路由** = workflow-executor（executeWorkflow）——DevelopService 只装配 + 暴露方法 + 类型收窄，不重写
- **声明加载** = workflow-loader（loadWorkflow/listWorkflows）
- **委派** = capability 服务（ctx.capabilities.delegate）——经 executor 既有惰性 ctx 默认路径（不传 delegate/loadCapability 时 executor 自己装配 capability 插件）
- 测试注入 seam：delegate/evaluate/loadCapability 经 DevelopRunOptions 透传 executor（不真实调 kimi）

## 模块间接线（谁连谁）

```text
主 agent
  └─ bash 后台拉起 → workflow CLI（bin.js → main.ts → cli.ts → commands/run.ts）
      └─ run handler：new Context() + ctx.plugin(CapabilitiesService) + ctx.plugin(DevelopService)
          ├─ 名字形式（--file develop，无 --step）→ ctx.develop.run({workflow, instance, timeoutMs})
          │   └─ DevelopService.run → workflow-loader.loadWorkflow（缺省 develop）
          │       └─ workflow-executor.executeWorkflow（断言 → 注入 → 委派 → 判据 → 路由）
          │           └─ ctx.capabilities.delegate → KimiProvider → 子 agent 执行
          ├─ 名字形式 + --step（plan 49 单步门禁）→ executor 直连（{startStep, singleStep: true}）
          │   └─ stage 服务级 API 保留（CLI 无消费方；未来如需单步门禁给 DevelopRunOptions 加 singleStep 透传）
          └─ 路径形式（含 / .md）→ resolveDeclaration + executeWorkflow 直连旁路（行为不变）
      └─ 落盘 .mypi/workflow/ → 结论 JSON
```

## 与 workflow CLI 的命令面关系

- workflow CLI 命令面不变（--file/--instance/--step/--timeout-ms 参数契约 + 对外错误码 ERR_WORKFLOW_* 零变化）——**注意 `--step` 语义已改单步门禁**（plan 49：只验证该步不连锁，非旧"起始步骤连锁"）
- 名字形式（`--file develop`，无 --step）走 develop 服务链路；名字形式 + --step 与路径形式走 executor 直连（`--step` 单步门禁接线在 run handler）
- 服务层错误码（ERR_DEVELOP_*）经 run handler `normalizeDevelopCode` 归一化为 ERR_WORKFLOW_*（命令面契约保持）

## 边界（不属于本模块）

- 编排推进逻辑（workflow-executor 职责——本模块复用不重写）
- 委派实现（capability 模块职责——KimiProvider）
- goal 集成 / 后台长跑 / 审批（workflow = 有界一次性委派，goal 属 openhands-client）
- agent-core provider（runtime/ 的 DelegationProvider seam 已预留，本期仍 kimi）
