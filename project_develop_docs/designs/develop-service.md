# develop-service 模块（开发流程 cordis 服务插件）设计

> 创建日期: 2026-08-14 04:50
> 场景: 把开发流程（orient/design/implement/test/verify 五步）从"CLI 工具 + 声明数据"升级为 cordis 服务插件——`DevelopService`（Service 子类）提供可注入服务入口，复用 workflow-executor 编排 + capability 委派，CLI 薄壳装配。对齐用户 AI-native 范式（cordis 插件化替代 kimi 原生 agent 工具做 coder 委派）。
> 关联 spec: `project_develop_docs/specs/modules/develop-service.md`

## 目标终态

`src/develop-service/` 独立模块（依赖 cordis）：`apply(ctx)` 注册 `ctx.develop` 服务——`run(opts)` 执行开发流程（复用 workflow-executor）+ `stage(opts)` 单步推进 + `listWorkflows()` 复用 loader。CLI（workflow CLI 改造）进程内装配 `DevelopService` + `CapabilitiesService` 两插件，命令面不变。develop-service → workflow → capability 单向依赖链。

## 架构

```mermaid
graph TD
    subgraph "调用方"
        MA[主 agent / workflow 用户] -->|bash 后台 + task notification| CLI
    end
    subgraph "develop-service 模块 src/develop-service/"
        APPLY[apply ctx → ctx.develop]
        APPLY --> DS[DevelopService<br/>Service 子类: run/stage/listWorkflows]
        DS --> EXEC[复用 workflow-executor<br/>executeWorkflow]
        DS --> LOAD[复用 workflow-loader<br/>loadWorkflow/listWorkflows]
    end
    subgraph "workflow CLI（消费壳，改造）"
        CLI[bin.js → main.ts → cli.ts]
        CLI --> ASSEMBLE[进程内 ctx.plugin<br/>DevelopService + CapabilitiesService]
        ASSEMBLE --> DS
    end
    subgraph "workflow 模块（编排层）"
        EXEC --> JE[judge-engine 判据]
        EXEC --> INJECT[task 注入 --instance/inputs]
        EXEC --> DELEGATE[ctx.capabilities.delegate]
    end
    subgraph "capability 模块（委派底座）"
        DELEGATE --> CAP[CapabilitiesService]
        CAP --> KP[KimiProvider<br/>spawn kimi --agent-file]
    end
    subgraph "声明（workflows/ 目录）"
        LOAD --> D1[develop.md<br/>meta + 5 步骤 + inputs]
    end
```

## 类型定义（先于实现，types.ts）

```ts
import type { Service } from "@deepseek-ai/cordis";
import type { WorkflowDeclaration, WorkflowResult } from "../workflow/types.ts";

/** develop 服务运行选项（对齐 WorkflowExecutorOptions 子集 + workflow 选择） */
export interface DevelopRunOptions {
  /** workflow 名（默认 "develop"）——复用 workflow-loader.loadWorkflow */
  workflow?: string;
  /** workflow 声明目录（复用 workflow-loader 默认目录，CLI 测试注入需要） */
  workflowDir?: string;
  /** 任务实例文件路径（plan 45 --instance 透传——注入每步 task 上下文块） */
  instance?: string;
  /** 整体超时毫秒（透传 executor） */
  timeoutMs?: number;
  /** 工作目录（透传 executor；默认 process.cwd()） */
  cwd?: string;
  /** 测试注入：委派函数（默认同进程 capability 服务 delegate） */
  delegate?: DelegateFn;
  /** 测试注入：判据求值器（默认 judge-engine evaluateJudge） */
  evaluate?: typeof evaluateJudge;
  /** 测试注入：capability 声明加载器（默认 ctx.capabilities.load） */
  loadCapability?: LoadCapabilityFn;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

/** 单步推进选项 = run 选项 + 起始步骤 id */
export interface DevelopStageOptions extends DevelopRunOptions {
  /** 起始步骤 id（透传 executor startStep——之前步骤标 skipped） */
  step: string;
}

/** 委派函数类型（复用 workflow types——不 import workflow runtime/） */
export type DelegateFn = (capability: string, task: string, opts: { cwd: string }) => Promise<DelegationResult>;
export type LoadCapabilityFn = (name: string) => CapabilityDeclaration | undefined;

/** develop 服务形状（cordis Service——ctx.develop，实现见 services/develop.ts） */
export interface DevelopService extends Service {
  run(opts?: DevelopRunOptions): Promise<WorkflowResult>;
  stage(opts: DevelopStageOptions): Promise<WorkflowResult>;
  listWorkflows(): WorkflowDeclaration[];
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const DEVELOP_ERROR_CODES = {
  UNKNOWN_WORKFLOW: "ERR_DEVELOP_UNKNOWN_WORKFLOW",       // workflow 声明不存在
  INVALID_OPTIONS: "ERR_DEVELOP_INVALID_OPTIONS",         // 参数校验失败（如 stage 缺 step）
  DELEGATION_FAILED: "ERR_DEVELOP_DELEGATION_FAILED",     // 委派失败（透传 delegate 结果——非基础设施异常）
} as const;
export type DevelopErrorCode = (typeof DEVELOP_ERROR_CODES)[keyof typeof DEVELOP_ERROR_CODES];
```

> 类型来源：DelegationResult/CapabilityDeclaration/WorkflowDeclaration/WorkflowResult 从 `../workflow/types.ts` 与 `../capability/types.ts` import type（不 import workflow/capability 的 runtime/——模块边界）。

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| develop 服务注册（ctx.develop）与业务方法（run/stage/listWorkflows） | 编排推进逻辑（workflow-executor 职责——本模块复用不重写） |
| workflow 选择与加载（复用 workflow-loader） | workflow 声明内容编写（那是流程拥有者，如 develop-workflow skill） |
| 委派通道（复用 ctx.capabilities.delegate） | 委派实现（capability 模块职责——KimiProvider） |
| CLI 装配（workflow CLI 进程内 ctx.plugin 两插件） | CLI 命令面扩展（命令面不变，只改装配） |
| 依赖：cordis + workflow 模块（import services + types）+ capability 服务 | 不 import workflow/capability 的 runtime/（模块边界 check 强制）；不依赖 openhands-client / openhands-mcp |

## 关键流程

### workflow run（CLI 装配 → develop 服务 → executor → capability 委派）

```mermaid
sequenceDiagram
    participant MA as 主 agent
    participant CLI as workflow CLI
    participant ASSEMBLE as ctx 装配
    participant DS as DevelopService
    participant EXEC as workflow-executor
    participant CAP as capability 服务
    participant DISK as .mypi/workflow/

    MA->>CLI: workflow run --file develop --instance <实例> (bash 后台)
    CLI->>ASSEMBLE: new Context() + ctx.plugin(DevelopService) + ctx.plugin(CapabilitiesService)
    ASSEMBLE->>DS: ctx.develop.run({workflow, instance, timeoutMs, delegate?})
    DS->>DS: 加载 workflow 声明（workflow-loader.loadWorkflow，缺省 develop）
    alt 声明不存在
        DS-->>CLI: ERR_DEVELOP_UNKNOWN_WORKFLOW
    else 存在
        DS->>EXEC: executeWorkflow(decl, {cwd, timeoutMs, instance, delegate, loadCapability, evaluate})
        loop 每个步骤
            EXEC->>EXEC: 断言 + 注入 + 委派
            EXEC->>CAP: ctx.capabilities.delegate(task, {capability, cwd})
            CAP-->>EXEC: 委派结果
            EXEC->>EXEC: 判据 → 分支路由（pass→next / fail→retry/abort）
        end
        EXEC-->>DS: WorkflowResult（ok/steps/stopReason）
        DS-->>CLI: 结构化结论 JSON
        CLI->>DISK: 落盘执行结果
        CLI-->>MA: exit 0/1
    end
```

### stage 单步推进

与 run 同链路，仅 `DevelopStageOptions.step` 透传 executor `startStep`（起始步骤之前标 skipped）——复用 plan 43 已实现的 startStep 语义，无新逻辑。

### 错误码归一化（CLI 装配）

CLI run handler 内 `normalizeDevelopCode`：服务层错误码 `ERR_DEVELOP_UNKNOWN_WORKFLOW → ERR_WORKFLOW_UNKNOWN_WORKFLOW`、`ERR_DEVELOP_INVALID_OPTIONS → ERR_WORKFLOW_INVALID_PARAMS`，其余原样——**命令面契约保持**（对外错误码零变化，路径形式与名字形式对外表现一致）。加载错误（loader 抛裸 Error）在服务层 `resolveDeclaration` catch 后包 `INVALID_DECLARATION` 码；执行错误保持无码（CLI catch 兜底 `WORKFLOW_ERROR`，对齐 dispatchCommand）。

## 设计原则

1. **薄服务壳（零重复实现）**（plan 44 死代码教训）——DevelopService 只做装配依赖 + 暴露业务方法 + 类型收窄；编排/注入/判据/路由全部复用 workflow-executor（53 测试的既有保障），新增能力只在服务壳层
2. **复用注入 seam**——executor 的 delegate/evaluate/loadCapability 测试替身经 DevelopRunOptions 透传，测试不真实调 kimi（与 capability/workflow 测试同模式）
3. **单向依赖链**——develop-service → workflow → capability（业务服务层 → 编排层 → 委派底座）；develop-service 不 import 任何 runtime/（模块边界 check 强制）
4. **CLI 命令面不变**——只改装配方式（ctx.plugin 两插件），run/list/help 命令与参数契约零变化（cli-contract check 保障）
5. **模板即约束**——DevelopService 按 service-plugin 模板形态（Service 子类 + super(ctx,'develop') + declare module 类型合并），是模板的第一个真实业务消费实例（验证模板可用性）
6. **Scope 归属**——DevelopService = App（cordis ctx 管理生命周期，进程内无状态持有）；执行结果落盘 `.mypi/workflow/`（Workspace 级，executor 既有行为）

## 与现有模块的关系

| 模块 | 关系 |
|------|------|
| capability | 委派底座（ctx.capabilities.delegate）——develop-service 经 workflow 间接触达，不直接 import |
| workflow | 编排层（executor/loader/judge 复用）——develop-service 唯一直接依赖的业务模块 |
| workflow CLI | 消费壳改造——进程内装配两插件，命令面不变 |
| capability templates | service-plugin 模板的第一个真实消费实例（验证模板可用性） |

## 模块结构（终态）

```
src/develop-service/
├── index.ts                 # apply(ctx) 注册 ctx.develop（导出 DevelopService）
├── services/
│   └── develop.ts           # DevelopService extends Service（run/stage/listWorkflows）
├── types.ts                 # DevelopRunOptions/DevelopStageOptions/DevelopService/错误码
├── agent.md                 # 内部主体自我认知（AI 开发指南）
├── README.md                # 外部主体认知（API/用法/接线）
├── devlog.md                # 过程记忆（决策/坑/演进）
└── develop-service.test.ts  # 服务注册/run/stage/list/共存/CLI 装配测试
```
