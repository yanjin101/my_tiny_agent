# judge-service 模块（judge 验证 cordis 服务插件）设计

> 创建日期: 2026-08-14 07:00
> 场景: cordis 插件生态第三个成员——把"验证裁决"（judge：委派验证 capability 做 LLM 裁决 + 二次解析裁决 JSON {ok, reason}）从 judge-engine 内联逻辑包成 JudgeService 服务插件，judge-engine 的 judge 分支改调服务（单一实现消内联）。对齐 develop-service 模式（薄服务壳复用底座）。
> 关联 spec: `project_develop_docs/specs/modules/judge-service.md`

## 目标终态

`src/judge-service/` 独立模块（依赖 cordis）：`apply(ctx)` 注册 `ctx.judge` 服务——`judge(task, opts)` 委派验证 capability + 裁决解析（复用 judge-engine 的 parseJudgeVerdict），返回 `JudgeVerdict {ok, reason}`。judge-engine 的 judge 分支改调 `ctx.judge.judge()`（经注入 seam 传服务引用），存量判据行为不变。judge-service → workflow → capability 单向依赖链。

## 架构

```mermaid
graph TD
    subgraph "调用方"
        WK[workflow 判据引擎 judge-engine] -->|judge 分支改调| JUDGE_SERVICE
        MA[主 agent / 其他消费方] -->|ctx.plugin 装配| JUDGE_SERVICE
    end
    subgraph "judge-service 模块 src/judge-service/"
        APPLY[apply ctx → ctx.judge]
        APPLY --> JS[JudgeService<br/>Service 子类: judge]
        JS --> DELEGATE[委派 capability 服务<br/>ctx.capabilities.delegate]
        JS --> PARSE[复用 judge-engine<br/>parseJudgeVerdict]
    end
    subgraph "workflow 模块（编排层）"
        WK --> JE[judge-engine<br/>file/grep/cmd 确定性判据 + judge 分支]
    end
    subgraph "capability 模块（委派底座）"
        DELEGATE --> CAP[CapabilitiesService]
        CAP --> KP[KimiProvider<br/>spawn kimi --agent-file]
    end
```

## 类型定义（先于实现，types.ts）

```ts
import type { Service } from "@deepseek-ai/cordis";
import type { DelegateFn } from "../workflow/types.ts";

/** 裁决结论（对齐 judge-engine parseJudgeVerdict 输出 {ok, reason}） */
export interface JudgeVerdict {
  ok: boolean;
  reason: string;
}

/** judge 服务选项 */
export interface JudgeOptions {
  /** 验证 capability 名（必填——委派目标，如 verifier） */
  capability: string;
  /** 工作目录（透传 delegate；默认 process.cwd()） */
  cwd?: string;
  /** 委派超时毫秒（透传 capability delegate） */
  timeoutMs?: number;
  /** 测试注入：委派函数（默认同进程 capability 服务 delegate） */
  delegate?: DelegateFn;
}

/** judge 服务形状（cordis Service——ctx.judge，实现见 services/judge.ts） */
export interface JudgeService extends Service {
  judge(task: string, opts: JudgeOptions): Promise<JudgeVerdict>;
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const JUDGE_ERROR_CODES = {
  INVALID_OPTIONS: "ERR_JUDGE_INVALID_OPTIONS",       // 参数校验失败（如 capability 缺失）
  DELEGATION_FAILED: "ERR_JUDGE_DELEGATION_FAILED",   // 委派通道层失败（delegate 返回 error / ok=false）——返回 fail 裁决而非 throw
  VERDICT_INVALID: "ERR_JUDGE_VERDICT_INVALID",       // 裁决契约破坏（空/非 JSON）——throw fatal（对齐 judge-engine 现有行为）
} as const;
export type JudgeErrorCode = (typeof JUDGE_ERROR_CODES)[keyof typeof JUDGE_ERROR_CODES];
```

> 类型来源：DelegateFn 从 `../workflow/types.ts` import type（不 import workflow/capability 的 runtime/——模块边界）。

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| judge 服务注册（ctx.judge）与 judge 方法（委派 + 裁决解析） | 裁决解析逻辑实现（judge-engine 的 parseJudgeVerdict——本模块导出复用不重写） |
| 委派通道（复用 capability 服务 delegate） | 委派实现（capability 模块职责——KimiProvider） |
| judge 判据的确定性分支（file/grep/cmd） | 判据引擎确定性逻辑（judge-engine 职责——本模块只接 judge 分支） |
| 依赖：cordis + workflow 模块（import services + types）+ capability 服务 | 不 import workflow/capability 的 runtime/（模块边界 check 强制）；不依赖 openhands-client / openhands-mcp |

## 关键流程

### JudgeService.judge（委派 + 裁决解析）

```mermaid
sequenceDiagram
    participant CONSUMER as 消费方（judge-engine judge 分支 / 主 agent）
    participant JS as JudgeService
    participant DELEGATE as capability 服务 delegate
    participant PARSE as parseJudgeVerdict

    CONSUMER->>JS: ctx.judge.judge(task, {capability, cwd, delegate?})
    alt capability 缺失
        JS-->>CONSUMER: throw ERR_JUDGE_INVALID_OPTIONS
    else 正常
        JS->>DELEGATE: delegate(capability, task, {cwd})
        alt 委派通道层失败（error / ok=false）
            DELEGATE-->>JS: DelegationResult（error/非 ok）
            JS-->>CONSUMER: {ok: false, reason: error.message}（fail 裁决，非 throw）
        else 委派 ok
            DELEGATE-->>JS: DelegationResult（output = 子 agent stdout）
            JS->>PARSE: parseJudgeVerdict(output, capability)
            alt 裁决契约破坏（空/非 JSON）
                PARSE-->>JS: throw（fatal）
                JS-->>CONSUMER: throw（VERDICT_INVALID 语义，fatal 穿透）
            else 裁决有效
                PARSE-->>JS: {ok, reason}
                JS-->>CONSUMER: JudgeVerdict
            end
        end
    end
```

### judge-engine judge 分支改调（单一实现）

```ts
// 改造前（judge-engine judge 分支内联）：
//   delegate(capability, task) → 委派通道层判断 → parseJudgeVerdict → passed/fail
// 改造后：
//   const verdict = await judgeService.judge(task, {capability, cwd});  // 经注入 seam 传服务引用
//   → verdict.ok ? passed : fail（detail 带 reason）
```

- **注入 seam**：judge-engine 的 `JudgeEngineOptions` 加 `judgeService?: JudgeService`（测试注入替身）；默认经 executor 既有的惰性 ctx 装配 `ctx.judge`（对齐 capability 默认路径模式）
- **委派通道层失败语义不变**：delegate 返回 error/ok=false → JudgeService 返回 `{ok:false}` fail 裁决（非 throw）——judge-engine 映射为 fail（非异常），与现状一致
- **裁决契约破坏语义不变**：parseJudgeVerdict throw → JudgeService 透传 throw（fatal）——judge-engine 包 JUDGE_FAILED，与现状一致

## 设计原则

1. **薄服务壳（零重复实现）**（plan 44 死代码教训）——JudgeService = 装配依赖 + 委派 + 裁决解析（复用 parseJudgeVerdict）；judge-engine 改调服务（单一实现，消内联）
2. **复用注入 seam**——delegate/judgeService 测试替身经 options 透传，测试不真实调 kimi（与 capability/workflow/develop-service 测试同模式）
3. **单向依赖链**——judge-service → workflow → capability（验证服务层 → 编排层 → 委派底座）；不 import 任何 runtime/（模块边界 check 强制）
4. **语义零变化**——judge 判据的外部行为（委派通道失败 = fail 非异常 / 契约破坏 = fatal throw）在改调前后完全一致（存量测试回归保障）
5. **模板即约束**——JudgeService 按 service-plugin 模板形态（Service 子类 + super(ctx,'judge') + declare module 类型合并）
6. **Scope 归属**——JudgeService = App（cordis ctx 管理生命周期，进程内无状态持有）

## 与现有模块的关系

| 模块 | 关系 |
|------|------|
| workflow | 复用 judge-engine 的 parseJudgeVerdict（导出）；judge-engine 的 judge 分支改调 ctx.judge（经注入 seam） |
| capability | 委派底座（ctx.capabilities.delegate）——judge-service 经注入 seam 间接触达 |
| develop-service | 平行关系（同属 cordis 服务插件生态：capability → develop-service → judge-service 依次落地） |
| capability templates | service-plugin 模板的第三个真实消费实例（能力验证） |

## 模块结构（终态）

```
src/judge-service/
├── index.ts                 # apply(ctx) 注册 ctx.judge（导出 JudgeService）
├── services/
│   └── judge.ts             # JudgeService extends Service（judge 方法）
├── types.ts                 # JudgeVerdict/JudgeOptions/JudgeService/错误码
├── agent.md                 # 内部主体自我认知（AI 开发指南）
├── README.md                # 外部主体认知（API/用法/接线）
├── devlog.md                # 过程记忆（决策/坑/演进）
└── judge-service.test.ts    # 服务注册/judge 方法/改调回归/共存测试
```
