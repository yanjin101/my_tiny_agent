# workflow 编排层（开发流程可执行化）设计

> 创建日期: 2026-08-14 00:50
> 场景: 把 develop-workflow（skill 文档 + 阶段 + LLM 自觉）改造成可执行 workflow 声明（meta + 声明式步骤，执行器确定性推进），agent-gateway（plan 42）作执行底座。重构蓝本 = dsh workflow 模型（meta/body 分离 + 纯编排 + 观察权/控制权分离 + fatal/null 二分 + seam）。
> 关联 spec: `project_develop_docs/specs/modules/workflow.md`
> 更新（2026-08-14, plan 44）：委派通道已改——agent-gateway 迁入 capability/runtime/，workflow 委派 = 同进程 `ctx.capabilities.delegate()`（本设计正文的 agent-gateway CLI 引用均指历史决策，实际以 capability 服务为准）。
> 更新（2026-08-14, plan 45）：**委派注入任务实例上下文**——`--instance` 显式注入实例文件上下文 + step `inputs:` 业务文件声明 + delegate 前 capability 能力前提断言（三决策拍板，见 spec §核心决策 7-9）。正文已按终态更新（含 plan 45 增量）。
> 更新（2026-08-14, plan 48）：**step 类型化（判据门禁混合型）**——显式 `- type: self|delegate`（self = 主 agent 步骤纯门禁：跳过委派只跑判据；delegate = 委派 capability，缺省）；develop.md 五步按真实职责标注（orient/design/test/verify = self，implement = delegate）。正文已按终态更新（含 plan 48 增量）。
> 更新（2026-08-14, plan 49）：**`--step` 单步门禁**——`run --step <阶段>` 只验证该步判据/委派，跑完即停（不沿 next 链连锁跑后续）；缺省连锁跑到 done（向后兼容）。正文已按终态更新（含 plan 49 增量）。
> 更新（2026-08-14, plan 50）：**声明变量 `{instance_file}`**——workflow 声明支持 `{instance_file}` 变量（run `--instance` 传的实例文件路径），判据可引用（如 orient 判据 `file: {instance_file}` 验证当前任务实例文件存在，解决 plan 43 硬编码旧文件局限）；只加这一个变量（最小面）。正文已按终态更新（含 plan 50 增量）。
> 更新（2026-08-14, plan 51）：**judge 判据绝对路径支持**——judge-engine file/grep 判据 `isAbsolute(path)` 判定：绝对直接用（不 join）/ 相对 join(cwd, path)；plan 50 toJudgePath 变通删除。正文已按终态更新（含 plan 51 增量）。

## 目标终态

`src/workflow/` 编排层 + `workflow` CLI：加载 workflow 声明（md：frontmatter meta + body 步骤列表），确定性推进——每步委派 agent-gateway 跑 capability 子 agent → 判据检查（确定性 + 可选 judge）→ 分支路由（pass→next / fail→retry/abort）。纯编排不做业务执行（业务 = 子 agent capability 委派）。第一个实例 = develop（orient/design/implement/test/verify 五步声明）。

## 架构

模块落点 `src/workflow/`（main.ts 入口 + cli.ts 纯逻辑 + registry.ts 命令注册表 + commands/ + bin.js 全局命令包装 + types.ts）。全局命令 `workflow` 注册到 package.json `bin`。

```mermaid
graph TD
    subgraph "调用方"
        MA[主 agent / workflow 用户] -->|bash 后台 + task notification| CLI
    end
    subgraph "workflow 编排层 src/workflow/"
        CLI[bin.js → main.ts → cli.ts]
        CLI --> REG[registry.ts 命令注册表]
        REG --> RUN[commands/run.ts 执行器]
        REG --> LIST[commands/list.ts 声明列表]
        REG --> HELP[commands/help.ts help --json]
        RUN --> LOAD[workflow-loader.ts<br/>读声明 md frontmatter + 步骤 + type + inputs]
        RUN --> EXEC[workflow-executor.ts<br/>逐步骤推进 + 分支路由 + 注入]
        EXEC --> TYPECHECK[step type 分流<br/>self = 纯门禁 / delegate = 委派+判据]
        EXEC --> PREREQ[delegate 前能力断言<br/>capability 存在 + 契约满足]
        EXEC --> JUDGE[judge-engine.ts<br/>确定性判据 + judge 委派]
        EXEC --> DELEGATE[委派 capability 服务<br/>ctx.capabilities.delegate]
        EXEC --> INJECT[task 注入<br/>--instance 实例上下文 + step inputs 内容]
    end
    subgraph "声明（workflows/ 目录）"
        LOAD --> D1[develop.md<br/>meta + 5 步骤 + type + inputs]
    end
    subgraph "执行底座（capability 模块）"
        DELEGATE --> CAP[capability 服务<br/>ctx.capabilities.delegate]
        CAP --> KP[KimiProvider<br/>spawn kimi --agent-file]
    end
```

## 类型定义（先于实现，types.ts）

```ts
/** workflow 声明 meta（frontmatter——dsh meta：身份/展示，只 shape 校验永不求值） */
export interface WorkflowMeta {
  name: string;              // kebab-case 唯一标识
  description: string;       // 用途
}

/** 确定性判据表达式（可机检——文件/grep/命令退出码） */
export type DeterministicJudge =
  | { kind: "file"; path: string }                        // 文件存在
  | { kind: "grep"; pattern: string; path: string }       // grep 命中
  | { kind: "cmd"; command: string; timeoutMs?: number }; // 命令退出码 0 = pass（timeoutMs 可选——缺省沿用 60s，plan 48 超时配置）

/** 判据：确定性 或 LLM judge（委派验证 capability） */
export type StepJudge =
  | DeterministicJudge
  | { kind: "judge"; capability: string };                // 委派验证 capability，结构化结论 ok/error

/** workflow 步骤类型（plan 48——self = 主 agent 步骤纯门禁 / delegate = 委派 capability） */
export type StepType = "self" | "delegate";

/** workflow 步骤（body——声明式控制流，非自由 JS） */
export interface WorkflowStep {
  id: string;                // 步骤名（如 orient/design/implement/test/verify）
  type?: StepType;           // plan 48：步骤类型（缺省 = delegate——向后兼容存量声明）
  capability?: string;       // 委派 capability 名（type=delegate 时必填；type=self 时不能出现）
  task: string;              // 任务书（子 agent 要执行的目标 + 边界；self 步骤 = 主 agent 的该阶段动作描述）
  inputs?: string[];         // plan 45：本步要读的业务文件路径列表（相对 cwd——声明式接线，执行器读内容注入 task）
  judge?: StepJudge;         // 判据（缺省 = 委派成功即 pass；self 步骤必须有 judge——纯门禁依赖判据）
  judgeTimeoutMs?: number;   // plan 48：步骤声明级 cmd 判据统一超时（优先级 步骤级 > 判据级 > 缺省 60s）
  pass: "next" | "done";     // 判据通过 → 下一步 / 结束
  next?: string;             // pass=next 时指向的步骤 id
  fail?: { action: "retry" | "abort"; retries?: number };  // 失败 → 重试 N 次 / 终止
}

/** workflow 声明（完整文件解析结果） */
export interface WorkflowDeclaration {
  meta: WorkflowMeta;
  steps: WorkflowStep[];     // 顺序 = 执行序（next 引用覆盖）
}

/** 单步骤执行结果 */
export interface StepResult {
  stepId: string;
  status: "pass" | "fail" | "skipped";
  delegation?: { ok: boolean; output: string; sessionDir: string; exitCode: number; elapsedMs: number };
  judge?: { kind: "file" | "grep" | "cmd" | "judge"; passed: boolean; detail: string };
  retryCount: number;
}

/** workflow 执行结果 */
export interface WorkflowResult {
  ok: boolean;
  meta: WorkflowMeta;
  steps: StepResult[];       // 全部已执行步骤（含失败/中止）
  stopReason: "completed" | "aborted" | "failed" | "timeout";  // 对齐 dsh WorkflowResult.stopReason
  error?: { code: string; message: string };
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const WORKFLOW_ERROR_CODES = {
  UNKNOWN_WORKFLOW: "ERR_WORKFLOW_UNKNOWN_WORKFLOW",     // 声明不存在
  INVALID_DECLARATION: "ERR_WORKFLOW_INVALID_DECLARATION", // 声明解析失败/步骤校验不过
  UNKNOWN_STEP: "ERR_WORKFLOW_UNKNOWN_STEP",             // --step 引用不存在
  JUDGE_FAILED: "ERR_WORKFLOW_JUDGE_FAILED",             // 判据执行异常（非 fail，是判据本身出错）
  ABORTED: "ERR_WORKFLOW_ABORTED",                       // 步骤 fail 且无 retry → abort
  INVALID_PARAMS: "ERR_WORKFLOW_INVALID_PARAMS",         // 参数校验失败
  TIMEOUT: "ERR_WORKFLOW_TIMEOUT",                       // 整体超时
  UNKNOWN_CMD: "ERR_WORKFLOW_UNKNOWN_CMD",               // 未知命令
  CAPABILITY_PREREQ: "ERR_WORKFLOW_CAPABILITY_PREREQ",   // plan 45：delegate 前 capability 能力前提断言失败（声明不存在 / judge 需 outputContract 缺失）——fail-loud 不进委派
  INPUTS_MISSING: "ERR_WORKFLOW_INPUTS_MISSING",         // plan 45：step inputs 声明的业务文件缺失——声明即契约，fail-loud 不静默跳过
} as const;
export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[keyof typeof WORKFLOW_ERROR_CODES];
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| workflow 声明加载/解析（frontmatter meta + body 步骤 + inputs，shape 校验） | 声明内容编写（那是流程拥有者，如 develop-workflow） |
| 执行器逐步骤推进 + 分支路由（pass/fail/retry/abort） | 业务执行（业务 = 子 agent capability 委派，走 capability 服务） |
| 判据引擎（确定性文件/grep/cmd + judge 委派） | LLM 验证裁决语义（那是 judge capability / capability 模块职责） |
| 委派 capability 服务（同进程 `ctx.capabilities.delegate`，plan 44） | 委派本身实现（capability 声明/KimiProvider——capability 模块职责） |
| task 注入（plan 45）：--instance 实例上下文 + step inputs 内容 → 委派 task | 实例文件内容编写（那是流程拥有者/主 agent 的 orient 产出） |
| delegate 前能力断言（plan 45）：capability 存在 + judge 需 outputContract | 能力契约定义（outputContract 是 capability 声明字段——capability 模块职责，workflow 只消费断言） |
| 依赖：capability 模块（import services + types）、node:child_process、node:fs | 不 import capability 的 runtime/、不依赖 openhands-client / openhands-mcp（模块边界 check 强制） |

## 关键流程

### 声明变量 {instance_file}（plan 50）

- workflow 声明支持 `{instance_file}` 变量 = run `--instance` 传的实例文件路径（当前任务实例文件）
- 引用位置：判据/步骤/task（如 orient 判据 `judge: file: {instance_file}`）——判据求值前做变量替换
- 无 `--instance` 时引用该变量的判据/步骤报错（变量未绑定 fail-loud，不静默吞）
- **只加这一个变量**（最小面解决 orient 判据 slug 化——plan 43 硬编码 workflow-orchestration.md 局限）；不做通用变量机制（后续按需扩展）

### judge 判据绝对路径支持（plan 51）

- judge-engine 的 file/grep 判据 path 判定：`isAbsolute(path)` → 绝对路径直接用（不 join）/ 相对路径 join(cwd, path)（现状）
- `{instance_file}` 替换出的绝对路径（含跨盘）直接判定——修复 plan 50 跨盘假阴性
- **plan 50 toJudgePath 变通删除**（executor 不再绝对→相对转换——judge-engine 支持绝对路径后变通是死代码）

### workflow run 执行流程

> **执行推进语义（plan 49）**：`--step <阶段>` = **单步门禁**——从该步开始执行，跑完即停（不沿 next 链连锁跑后续），该步之前步骤标 skipped；缺省（无 --step）= 从第一步连锁跑到 done（向后兼容存量）。单步模式实现 = 执行完起始步后 break 循环（不执行 `currentId = step.next!`）。

```mermaid
sequenceDiagram
    participant MA as 主 agent
    participant CLI as workflow CLI
    participant LOAD as workflow-loader
    participant EXEC as workflow-executor
    participant PREREQ as 能力前提断言
    participant CAP as capability 服务
    participant JE as judge-engine
    participant DISK as .mypi/workflow/

    MA->>CLI: workflow run --file <decl> --step <阶段> --instance <实例文件> (bash 后台)
    CLI->>LOAD: 解析声明（meta + 步骤 + type + inputs）
    alt 声明不存在/校验不过
        LOAD-->>CLI: ERR_WORKFLOW_UNKNOWN_WORKFLOW / INVALID_DECLARATION
    else 存在
        loop 每个步骤（next 引用覆盖顺序；单步模式只跑起始步即停）
            alt step.type = self（plan 48 纯门禁——主 agent 步骤）
                EXEC->>JE: 只求值判据（file/grep/cmd/judge——不委派）
                JE-->>EXEC: passed/failed + detail
            else step.type = delegate（或缺省）
                PREREQ->>PREREQ: delegate 前断言（capability 存在 + judge 契约）
                alt 断言不过
                    PREREQ-->>CLI: ERR_WORKFLOW_CAPABILITY_PREREQ（fail-loud，不进委派）
                else 通过
                    EXEC->>EXEC: task 注入（--instance 实例上下文 + step inputs 内容）
                    EXEC->>CAP: ctx.capabilities.delegate(task, {capability, cwd})
                    CAP-->>EXEC: 委派结果（ok/output/sessionDir/exitCode）
                    alt 步骤有 judge
                        EXEC->>JE: 求值判据（file/grep/cmd/judge）
                        JE-->>EXEC: passed/failed + detail
                    end
                end
            end
            alt pass
                alt 单步模式（--step 指定）→ 记录 pass → 停（不连锁）
                else 连锁模式（缺省）→ 记录 pass → next 或 done
                end
            else fail
                alt fail.action = retry 且 retries 未耗尽
                    EXEC->>EXEC: 重试该步骤
                else
                    EXEC-->>CLI: ERR_WORKFLOW_ABORTED
                end
            end
        end
        CLI->>DISK: 落盘执行结果 JSON
        CLI-->>MA: 结构化结论 JSON（exit 0/1）
    end
```

### workflow 声明 → 执行映射

声明 frontmatter（meta）只做 shape 校验，永不求值（dsh 原则）；body 步骤列表 = 声明式控制流。每步：`type` 分流（plan 48）——`self` 纯门禁（跳过委派只跑判据）/ `delegate` 委派 capability + 判据（确定性优先，judge 兜底动态判断）+ `pass`/`fail` 分支。执行器按 `next` 引用推进（缺省按声明顺序），纯编排不直接执行业务。

## 设计原则

1. **meta/body 分离**（dsh）——meta 只 shape 校验永不求值；body = 声明式步骤（非自由 JS——用户拍板）
2. **纯编排控制面**（dsh）——workflow 只做委派 + 判据 + 路由；业务 = 子 agent capability 委派；无 bash/fs 直接执行（判据的 cmd 例外——只读检查命令）
3. **确定性 + 可选 judge**（项目混合驱动）——判据默认确定性（文件/grep/命令退出码，可机检可调试），judge 仅覆盖确定性无法表达的动态判断
4. **观察权/控制权分离**（dsh + e2e-supervision）——执行结果落盘 + 结构化结论返回，主 agent 观测不介入
5. **fatal/null 二分**（dsh 错误纪律）——声明校验/判据引擎异常 = 致命穿透（错误码）；步骤委派失败 = 走 fail 分支（retry/abort），不混为基础设施异常
6. **seam 可替换**——workflow 引擎（本模块）与委派 provider（capability 模块）两层正交：换引擎不换底座，换底座不换引擎
7. **Scope 归属**——执行结果落盘 `.mypi/workflow/`（Workspace 级）；网关自身无状态（App 级纯函数 + 本地一次性进程）
8. **任务实例上下文确定性注入**（plan 45，dsh"业务文件以数据形式进入"）——task 文本不做自由变量渲染，改为上下文块拼接：`--instance` 实例文件 + step `inputs` 业务文件 → 执行器读内容/路径，追加入委派 task；子 agent 拿到的是"具体任务 + 业务文件内容"，不是模板占位符
9. **委派前断言（fail-loud，不进委派）**（plan 45，对齐 dsh tool-ralph requireFreshProvider）——delegate 前校验 capability 声明存在 + step 契约满足（judge 判据需 outputContract）——不满足直接报 `ERR_WORKFLOW_CAPABILITY_PREREQ`，不进入委派（防止"委派了才发现形态不对"的晚失败）
10. **step 类型分流（plan 48）**——self = 主 agent 步骤纯门禁（跳过委派只跑判据，不绿 → fail/abort 不前进）；delegate = 委派 capability + 判据——执行器按 type 分流，两类步骤共用判据/分支路由（无逻辑分叉）
11. **skill 知识源 + workflow 强制**（plan 48）——develop-workflow skill 降级为知识源（怎么写 spec/design 细则），workflow 负责阶段推进强制（每阶段跑 step 判据门禁）——两存并行职责分工明确
12. **单步门禁（plan 49）**——`--step` = 单步验证模式（跑完该步即停不连锁），主 agent 每阶段干完跑一次轻量门禁；缺省连锁模式（向后兼容）——单步/连锁共用同一单步执行逻辑（无逻辑分叉）
13. **声明变量最小面（plan 50）**——`{instance_file}` 唯一变量（当前任务实例文件路径），判据求值前替换；无 --instance 引用 → fail-loud（变量未绑定不静默吞）；不做通用变量机制（超当前需求）
14. **判据路径语义（plan 51）**——file/grep 判据 path 绝对直接用 / 相对 join（isAbsolute 判定）；`{instance_file}` 跨盘绝对路径正常判定；变通删除（toJudgePath 死代码清除）
