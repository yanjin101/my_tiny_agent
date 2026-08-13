# develop-service 模块（开发流程 cordis 服务插件）规格

> 创建日期: 2026-08-14 04:40
> 场景: 用户确认 AI-native 开发范式方向后问"开发流程的 cordis 插件做好了吗"——主 agent 核实：capability 模块（cordis 插件底座）已做好（plan 44/45），但开发流程本身还不是插件（develop 五步 = workflow 声明数据 + CLI 执行器）。用户拍板"可以 开始吧"——把开发流程业务能力做成真实 cordis 服务插件（DevelopService）。

## 业务场景

**把"开发流程（orient/design/implement/test/verify 五步）"从"CLI 工具 + 声明数据"升级为"cordis 服务插件"**——`DevelopService`（Service 子类）提供开发流程的可注入服务入口：run 执行开发流程（复用 workflow-executor 编排 + capability 委派），stage 推进单步。消费方（CLI 薄壳 / 未来主 agent 进程内装配）`ctx.plugin(DevelopService)` 即用——开发流程成为 cordis 插件生态的正式成员，模板即约束（Service 子类 + 方法落点），对齐用户 AI-native 范式（"agent-core 通过插件的方式替代 kimi code 原生 agent 工具进行 coder 委派"）。

## 功能范围

### 什么要做

1. **`src/develop-service/` 独立模块**（依赖 cordis，新能力通道）：
   - `index.ts`：`apply(ctx)` 注册 `ctx.develop` 服务（Service 子类）
   - `services/develop.ts`：`DevelopService extends Service`——`run(opts)` / `stage(opts)` / `listWorkflows()`（复用 workflow 模块能力）
   - `types.ts` + 模块三件套（agent.md/README/devlog）
2. **DevelopService 复用底座（不重复实现，plan 44 死代码教训）**：
   - workflow-executor（`executeWorkflow`——加载/注入/判据/路由不动）+ workflow-loader（`loadWorkflow`/`listWorkflows`）
   - capability 服务（`ctx.capabilities.delegate`——委派通道 + plan 45 注入）
   - **DevelopService 自身 = 薄服务壳**：装配依赖 + 暴露业务方法 + 类型收窄，不重写编排逻辑
3. **CLI 装配插件**：workflow CLI（或新入口）进程内 `ctx.plugin(DevelopService)` + `ctx.plugin(CapabilitiesService)`，run/stage 命令调服务方法——消费链 = 主 agent bash 调 CLI → CLI 装配插件 → 服务内 delegate
4. **消费闭环验证**：服务注册（ctx.develop 可解析）/ run 执行（mock delegate + 复用 executor 测试）/ stage 单步 / 与 capability 服务同 ctx 共存

### 什么不做（Out of Scope，必填）

- **不做**：重写 workflow-executor/loader/judge（复用——零重复实现）
- **不做**：workflow 模块整体迁移进 develop-service（executor 留原模块，DevelopService 依赖它——依赖方向 develop-service → workflow → capability）
- **不做**：替代 workflow CLI（CLI 保留为消费壳，命令面不变——只改内部装配方式）
- **不做**：agent-core provider 接入（runtime/ 的 DelegationProvider seam 已预留，本期仍 kimi）
- **不做**：goal 集成 / 后台长跑 / 审批（workflow = 有界一次性委派，goal 属 openhands-client）
- **不做**：存量其他模块迁移（capability/workflow 保持现状，develop-service 是新能力通道）

## 约束

- 依赖 `@deepseek-ai/cordis`（已引入）+ workflow 模块（import services + types，不 import 内部实现细节）+ capability 服务（ctx.capabilities.delegate）
- module-boundaries：develop-service → workflow → capability 单向依赖链；develop-service 不 import workflow 的 runtime/ 或 capability 的 runtime/（check 红线登记）
- 错误码 ERR_DEVELOP_*（CLI Harness 标准）
- 复用 executor 测试注入 seam（delegate/evaluate/loadCapability 替身——不真实调 kimi）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 插件形态 | DevelopService 业务插件（Service 子类：run/stage/listWorkflows） | AskUserQuestion 拍板"DevelopService 业务插件（推荐）"——开发流程成为可注入服务；排除 workflow 整体插件化（改动面大）与只做示范插件（范围太小） | §功能范围 1 |
| 复用关系 | 复用 workflow-executor（编排/注入/判据/路由不动），DevelopService = 薄服务壳 | AskUserQuestion 拍板"复用 executor（推荐）"——plan 44 死代码教训（零重复实现）；排除替代 executor（重复实现风险高） | §功能范围 2 |
| 消费链 | CLI 装配插件：主 agent bash 调 workflow CLI → CLI 进程内 ctx.plugin(DevelopService+CapabilitiesService) | AskUserQuestion 拍板"CLI 装配插件（推荐）"——消费链不变，插件被 CLI 薄壳装配；排除 agent 壳装配（链路更深一层） | §功能范围 3 |
| 模块落点 | 新建 `src/develop-service/`（依赖 cordis 的独立模块） | 对齐 capability 模块模式（依赖 cordis 的独立模块）；不塞进 workflow（workflow 是编排层，develop-service 是业务服务层） | §功能范围 1 |
| 依赖方向 | develop-service → workflow → capability（单向） | 分层：业务服务（上）→ 编排（中）→ 委派底座（下）；check 红线登记 | §约束 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **DevelopService 服务（cordis ctx 装配）** 上测试（单接缝覆盖全部原始目标）：
- 服务注册（`ctx.develop` 可解析——declare module 类型合并 + 运行时注册）
- run 执行（mock delegate/loadCapability 替身——不真实调 kimi；断言复用 executor 的注入/判据/路由行为）
- stage 单步推进（startStep 参数透传）
- listWorkflows（复用 workflow-loader.listWorkflows）
- 与 capability 服务同 ctx 共存（ctx.plugin 两个插件无冲突）
- CLI 装配冒烟（workflow CLI 装配 develop 服务后 run/stage 命令可用——mock delegate 经 CliOptions 注入）

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 插件形态 | DevelopService 业务插件 / workflow 整体插件化 / 只做示范插件 | **DevelopService 业务插件** | 用户要"开发流程的 cordis 插件"——业务能力封装成可注入服务；workflow 整体插件化改动面大（executor/loader/judge/CLI 全动）；只做示范插件（judge wrap）验证不了开发流程插件化目标 |
| 2 | 复用关系 | 复用 executor / 替代 executor | **复用 executor** | plan 44 死代码教训（"功能代码必须接线"）；executor 已有 53 测试，替代 = 重复实现 + 双份维护；DevelopService = 薄服务壳（装配 + 暴露方法 + 类型收窄） |
| 3 | 消费链 | CLI 装配插件 / agent 壳装配 | **CLI 装配插件** | 主 agent 是 kimi CLI 不能直接进程内调 cordis ctx；workflow CLI 是现有 Node 入口，进程内 ctx.plugin 最薄；agent 壳装配 = 多一层 kimi --agent-file 往返 |
| 4 | 模块落点 | 新建 src/develop-service/ / 塞进 workflow | **新建 src/develop-service/** | 业务服务层 ≠ 编排层（workflow 管流程推进，develop-service 管开发流程业务语义）；对齐 capability 模块模式（依赖 cordis 的独立模块） |

## 接口定义

### develop 服务（cordis Service）

```ts
import { Service, type Context } from "@deepseek-ai/cordis";

// 声明合并：ctx.develop 类型
declare module "@deepseek-ai/cordis" {
  interface Context { develop: DevelopService }
}

export class DevelopService extends Service {
  constructor(ctx: Context) { super(ctx, "develop"); }
  run(opts?: DevelopRunOptions): Promise<WorkflowResult>;   // 执行开发流程（复用 workflow-executor）
  stage(opts: DevelopStageOptions): Promise<WorkflowResult>; // 单步推进（startStep 透传）
  listWorkflows(): WorkflowDeclaration[];                    // 复用 workflow-loader
}
export function apply(ctx: Context) { ctx.plugin(DevelopService); }
```

- `DevelopRunOptions`：`{ workflow?: string; workflowDir?: string; instance?: string; timeoutMs?: number; cwd?: string; delegate?; evaluate?; loadCapability?; log? }`（workflow 默认 develop；workflowDir 注入 CLI 测试所需；instance 透传 plan 45 注入；delegate/evaluate/loadCapability/log = 测试注入 seam，透传 executor）
- `DevelopStageOptions`：`DevelopRunOptions & { step: string }`
- 复用 executor 注入 seam（delegate/evaluate/loadCapability 测试替身经 options 透传）

### CLI 装配（消费链）

```
workflow run --file <decl> [--instance <实例>] ...   # 现有命令面不变
  └─ 内部改造：ctx.plugin(CapabilitiesService) + ctx.plugin(DevelopService) → ctx.develop.run()
```

## 成功标准

1. `src/develop-service/` 模块落盘：index.ts（apply 注册 ctx.develop）+ services/develop.ts（Service 子类）+ types.ts + 三件套
2. `ctx.develop.run()` 执行开发流程（复用 workflow-executor——mock delegate，不真实调 kimi）；`stage()` 单步推进；`listWorkflows()` 复用 loader
3. CLI 装配插件：workflow CLI 进程内装配 DevelopService + CapabilitiesService，run/stage 命令可用（命令面不变）
4. 与 capability 服务同 ctx 共存无冲突（ctx.plugin 两插件）
5. 测试全绿（服务注册/run/stage/list/共存/CLI 装配）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
6. 术语表登记 develop-service 词条 + AGENTS 树同步 + module-boundaries 新红线（develop-service → workflow → capability 单向）

## 待办/开放问题

- 2026-08-14：DevelopService 放 `src/develop-service/`（新模块）vs `src/workflow/services/`（workflow 子目录）——design 定（倾向新模块——业务服务层与编排层分离）
- 2026-08-14：CLI 装配方式——workflow CLI 内部改装配（run/stage 命令调 ctx.develop）vs 新增 develop CLI——design 定（倾向 workflow CLI 改造，命令面不变）
- 2026-08-14：DevelopService.run 的 workflow 参数（默认 develop / 可指定其他 workflow）——design 定
