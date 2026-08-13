# workflow 编排层（开发流程可执行化）设计

> 创建日期: 2026-08-14 00:50
> 场景: 把 develop-workflow（skill 文档 + 阶段 + LLM 自觉）改造成可执行 workflow 声明（meta + 声明式步骤，执行器确定性推进），agent-gateway（plan 42）作执行底座。重构蓝本 = dsh workflow 模型（meta/body 分离 + 纯编排 + 观察权/控制权分离 + fatal/null 二分 + seam）。
> 关联 spec: `project_develop_docs/specs/modules/workflow.md`

## 目标终态

`src/workflow/` 编排层 + `workflow` CLI：加载 workflow 声明（md：frontmatter meta + body 步骤列表），确定性推进——每步委派 agent-gateway 跑 capability 子 agent → 判据检查（确定性 + 可选 judge）→ 分支路由（pass→next / fail→retry/abort）。纯编排不做业务执行（业务 = 子 agent capability 委派）。第一个实例 = develop（orient/design/implement/test/verify 五步声明）。

## 架构

模块落点 `src/workflow/`（仿 agent-gateway 结构：main.ts 入口 + cli.ts 纯逻辑 + registry.ts 命令注册表 + commands/ + bin.js 全局命令包装 + types.ts）。全局命令 `workflow` 注册到 package.json `bin`。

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
        RUN --> LOAD[workflow-loader.ts<br/>读声明 md frontmatter + 步骤]
        RUN --> EXEC[workflow-executor.ts<br/>逐步骤推进 + 分支路由]
        EXEC --> JUDGE[judge-engine.ts<br/>确定性判据 + judge 委派]
        EXEC --> DELEGATE[委派 agent-gateway<br/>spawn agent-gateway run]
    end
    subgraph "声明（workflows/ 目录）"
        LOAD --> D1[develop.md<br/>meta + 5 步骤]
    end
    subgraph "执行底座（agent-gateway）"
        DELEGATE --> AG[agent-gateway CLI<br/>capability 声明 + KimiProvider]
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
  | { kind: "cmd"; command: string };                     // 命令退出码 0 = pass

/** 判据：确定性 或 LLM judge（委派验证 capability） */
export type StepJudge =
  | DeterministicJudge
  | { kind: "judge"; capability: string };                // 委派验证 capability，结构化结论 ok/error

/** workflow 步骤（body——声明式控制流，非自由 JS） */
export interface WorkflowStep {
  id: string;                // 步骤名（如 orient/design/implement/test/verify）
  capability: string;        // 委派 agent-gateway 的 capability 名
  task: string;              // 任务书（子 agent 要执行的目标 + 边界）
  judge?: StepJudge;         // 判据（缺省 = 委派成功即 pass）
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
} as const;
export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[keyof typeof WORKFLOW_ERROR_CODES];
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| workflow 声明加载/解析（frontmatter meta + body 步骤，shape 校验） | 声明内容编写（那是流程拥有者，如 develop-workflow） |
| 执行器逐步骤推进 + 分支路由（pass/fail/retry/abort） | 业务执行（业务 = 子 agent capability 委派，走 agent-gateway） |
| 判据引擎（确定性文件/grep/cmd + judge 委派） | LLM 验证裁决语义（那是 judge capability / agent-gateway 职责） |
| 委派 agent-gateway（spawn `agent-gateway run --capability X --task Y`） | 委派本身实现（capability 声明/KimiProvider——agent-gateway 职责） |
| 依赖：agent-gateway CLI（外部命令）、node:child_process、node:fs | 不依赖 agent-server / openhands-client / openhands-mcp（模块边界 check 强制） |

## 关键流程

### workflow run 执行流程

```mermaid
sequenceDiagram
    participant MA as 主 agent
    participant CLI as workflow CLI
    participant LOAD as workflow-loader
    participant EXEC as workflow-executor
    participant JE as judge-engine
    participant AG as agent-gateway CLI
    participant DISK as .mypi/workflow/

    MA->>CLI: workflow run --file <decl> (bash 后台)
    CLI->>LOAD: 解析声明（meta + 步骤）
    alt 声明不存在/校验不过
        LOAD-->>CLI: ERR_WORKFLOW_UNKNOWN_WORKFLOW / INVALID_DECLARATION
    else 存在
        loop 每个步骤（next 引用覆盖顺序）
            EXEC->>AG: spawn agent-gateway run --capability <step.capability> --task <step.task>
            AG-->>EXEC: 委派结果（ok/output/sessionDir/exitCode）
            alt 步骤有 judge
                EXEC->>JE: 求值判据（file/grep/cmd/judge）
                JE-->>EXEC: passed/failed + detail
            end
            alt pass
                EXEC->>EXEC: 记录 pass → next 或 done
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

声明 frontmatter（meta）只做 shape 校验，永不求值（dsh 原则）；body 步骤列表 = 声明式控制流。每步：`capability` 委派 agent-gateway + `judge` 判据（确定性优先，judge 兜底动态判断）+ `pass`/`fail` 分支。执行器按 `next` 引用推进（缺省按声明顺序），纯编排不直接执行业务。

## 设计原则

1. **meta/body 分离**（dsh）——meta 只 shape 校验永不求值；body = 声明式步骤（非自由 JS——用户拍板）
2. **纯编排控制面**（dsh）——workflow 只做委派 + 判据 + 路由；业务 = 子 agent capability 委派；无 bash/fs 直接执行（判据的 cmd 例外——只读检查命令）
3. **确定性 + 可选 judge**（项目混合驱动）——判据默认确定性（文件/grep/命令退出码，可机检可调试），judge 仅覆盖确定性无法表达的动态判断
4. **观察权/控制权分离**（dsh + e2e-supervision）——执行结果落盘 + 结构化结论返回，主 agent 观测不介入
5. **fatal/null 二分**（dsh 错误纪律）——声明校验/判据引擎异常 = 致命穿透（错误码）；步骤委派失败 = 走 fail 分支（retry/abort），不混为基础设施异常
6. **seam 可替换**——workflow 引擎（本模块）与委派 provider（agent-gateway）两层正交：换引擎不换底座，换底座不换引擎
7. **Scope 归属**——执行结果落盘 `.mypi/workflow/`（Workspace 级）；网关自身无状态（App 级纯函数 + 本地一次性进程）
