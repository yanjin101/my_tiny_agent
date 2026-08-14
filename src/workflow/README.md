# workflow — 编排层（开发流程可执行化）

> 创建日期: 2026-08-14 00:55
> 场景: 把 develop-workflow（skill 文档 + LLM 自觉）改造成可执行 workflow 声明（meta + 声明式步骤，执行器确定性推进）。外部主体对模块的认知（内部自我认知见 `agent.md`，过程记忆见 `devlog.md`）。

## 定位（一句话）

主 agent 通过 `workflow` CLI 加载 workflow 声明（md：meta + 步骤列表），确定性推进：每步委派 capability 服务（`ctx.capabilities.delegate`，进程内消费）→ 判据检查（确定性 + 可选 judge）→ 分支路由（pass→next / fail→retry/abort）。纯编排不做业务执行（业务 = 子 agent capability 委派）。

## 领域设计（placement tree）

- `domain: workflow（App 级无状态 + Workspace 级落盘）`
- `serves`：主 agent / workflow 用户（接入方式 = CLI 子进程调用；执行是一次性本地进程，跑完退出）
- `exposes`：
  - `run --file <声明>` — 执行 workflow（逐步骤推进，返回结构化进度/结论 JSON）
  - `list` — 列出 workflows/ 目录下声明的 workflow（name/description/步骤数）
  - `help --json` — CLIHelpResponse 契约（CLI Harness 标准）
- `depends`：**capability 模块**（委派通道，`ctx.capabilities.delegate` 进程内服务调用）、node:child_process、node:fs；**不 import** capability 的 runtime/（只 import services + types）、openhands-client / openhands-mcp（模块边界 check 强制）

## 暴露端点白名单

| 端点 | 形态 | 参数 | 说明 |
|------|------|------|------|
| `workflow run` | CLI 子命令 | `--file`（必填，声明路径）/ `--instance`（可选，任务实例文件路径——plan 45）/ `--step`（可选，**单步门禁**——只验证该步判据/委派，跑完即停不连锁，plan 49）/ `--timeout-ms`（可选） | 执行 workflow；`--instance` 时每步委派 task 注入实例文件上下文；`--step` 时只跑该步（之前步骤 skipped）；输出 `{status:"ok",data:{ok,meta,steps,stopReason}}` 或 `{status:"error",code,message}` |
| `workflow list` | CLI 子命令 | 无 | 列出 workflows/ 声明的 workflow（name/description/步骤数） |
| `workflow help` | CLI 子命令 | `--json` | CLIHelpResponse 契约（version/cli/description/commands+params） |

> 未知端点 → 拒绝（registry 未注册即报 ERR_WORKFLOW_UNKNOWN_CMD）。**裸能力 wrap**：声明路径经 `--file` 注入，workflow 声明文件路径由内部定位。

## workflow 声明（核心概念）

workflow 声明 = md 文件（`src/workflow/workflows/{name}.md`）：

- **meta**（frontmatter）：`name` / `description` —— 身份/展示，只 shape 校验永不求值（dsh 原则）
- **body**（步骤列表）：`## step: {id}` 块 —— `type`（可选，`self|delegate`——plan 48）/ `capability`（委派 capability 服务的 capability 名）/ `task`（任务书）/ `inputs`（可选，本步要读的业务文件路径列表——plan 45）/ `judge`（判据：file/grep/cmd 确定性 或 judge 委派验证）/ `pass → next|done` / `fail → retry(N)|abort`

新增 workflow = 新增 .md 文件，不改代码。

### 任务实例上下文注入（plan 45）

- **`--instance <实例文件路径>`**（run 参数，可选）：执行器读实例文件（如 `instance_workflow/develop/{slug}.md`），把任务关键信息（路径 + 内容）注入每步委派 task（上下文块拼接）——子 agent 拿到"具体是哪个 plan/模块"的确定性上下文；不传则行为与旧版一致
- **`inputs:`**（step 字段，可选）：业务文件路径列表（相对 cwd）——执行器读这些文件把内容/路径注入该步 task；文件缺失 → `ERR_WORKFLOW_INPUTS_MISSING` fail-loud（声明即契约，不静默跳过）
- **判据能力断言（plan 45 + 48）**：委派前校验 capability 声明存在；`judge: judge:` 判据要求该 capability 有 `outputContract`——不满足 → `ERR_WORKFLOW_CAPABILITY_PREREQ` fail-loud（委派步骤进委派前断言，self 步骤进判据前断言——共用 assertJudgePrereq，对齐 dsh tool-ralph requireFreshProvider）

### 声明变量 {instance_file}（plan 50）

- workflow 声明支持 `{instance_file}` 变量 = run `--instance` 传的实例文件路径（当前任务实例文件）
- 引用位置：file 判据 path / grep path / cmd command / **task 文本**（buildTaskContext 内替换）——如 orient 判据 `judge: file: {instance_file}` 验证当前任务实例文件存在
- **无 --instance 引用 → `ERR_WORKFLOW_INVALID_DECLARATION` fail-loud**（绑定检查：连锁模式全声明早报错；单步门禁 `--step` 只查将执行的那一步——plan 50 + 审查处置）
- 只加这一个变量（最小面解决 orient 判据 slug 化——plan 43 硬编码旧文件局限）；不做通用变量机制
- 注意：`--instance` 建议用项目内相对路径（跨盘绝对路径 + file 判据有假阴性局限，见 workflow devlog）

### step 类型（plan 48——判据门禁混合型）

- **`- type: self`** = 主 agent 步骤（**纯门禁**）：完全跳过委派，只跑 `judge` 判据（file/grep/cmd/judge 全支持）——判据不绿 → fail/abort 不前进。**capability 不能出现**，**judge 必填**（shape 校验强制）。场景：主 agent 职责的阶段（orient/design/test/verify——spec 要用户拍板，不是 coder 能干的）
- **`- type: delegate`**（或缺省）= 委派步骤：委派 capability + 判据（现状行为）。capability 必填
- **`- judge-timeout-ms: <毫秒>`**（step 字段，可选）：cmd 判据统一超时（仅对 cmd 判据生效；优先级 步骤级 > 判据级 > 缺省 60s）——`npm test`/`npm run verify` 等长命令须配置（如 300000），否则 60s 截断
- **缺省 = delegate**：无 type 字段的存量声明行为不变（向后兼容）
- **`--step` 单步门禁（plan 49）**：`run --step <阶段>` 只验证该步（self 跑 judge / delegate 委派+判据），跑完即停**不连锁跑后续**（该步之前步骤标 skipped）；缺省（无 --step）从第一步连锁跑到 done——主 agent 干完一阶段跑一次轻量门禁
- **用途**：主 agent 每阶段干完跑 `workflow run --file develop --step <阶段>`——workflow 是阶段推进强制门禁（判据不绿不前进），主 agent 不能跳过/遗忘阶段；develop-workflow skill 降级为知识源（怎么写细则），推进走 workflow

## 判据表达式（确定性 + judge）

| 判据 | 语法 | 语义 |
|------|------|------|
| 文件存在 | `judge: file: <相对路径或绝对路径>` | 文件存在（**目录不算**，`isFile()` 判定）= pass；**path 绝对直接用、相对 join cwd**（plan 51——`{instance_file}` 跨盘绝对路径可用） |
| grep 命中 | `judge: grep: <pattern> <path>` | 内容匹配 = pass；path 绝对直接用、相对 join cwd（plan 51） |
| 命令退出码 | `judge: cmd: <命令>` | 退出码 0 = pass |
| LLM 验证 | `judge: judge: <capability>` | 委派 capability 服务验证；外层通道 ok 后**二次解析子 agent 裁决 JSON `{ok, reason}`**（ok=true → pass；ok=false → fail；裁决契约破坏（空/非 JSON）= fatal 穿透） |

> 判据确定性优先（可机检可调试）；judge 仅覆盖确定性无法表达的动态判断（对齐项目"确定性工程 × Agent 混合驱动"）。

## 模块间接线（谁连谁）

```text
主 agent
  └─ bash 后台拉起 → workflow CLI（bin.js → main.ts → cli.ts → registry.ts）
      ├─ run    → workflow-loader（读 workflows/*.md：meta + 步骤 + inputs）→ workflow-executor
      │           ├─ 前置 → delegate 前能力断言（capability 存在 + judge 契约——plan 45）
      │           ├─ 注入 → task 上下文块（--instance 实例文件 + step inputs 内容——plan 45）
      │           ├─ 委派 → capability 服务（ctx.capabilities.delegate）→ runtime/KimiProvider → 子 agent 执行
      │           ├─ 判据 → judge-engine（file/grep/cmd 本地求值 或 judge 委派 capability 服务）
      │           └─ 路由 → pass→next / fail→retry/abort → 落盘 .mypi/workflow/ → 结论 JSON
      ├─ list   → workflow-loader.listWorkflows()
      └─ help   → CLIHelpResponse 契约 JSON
```

## 边界（不属于本模块）

- goal 集成（后台/恢复/审批/整体超时）——openhands-client goal API 职责，workflow = 有界一次性委派
- 委派实现（capability 声明/KimiProvider）——capability 模块职责，workflow 只消费其服务（进程内 ctx.capabilities.delegate）
- develop-workflow skill 替换——知识源保留，workflow 实例是可执行化投影（实例验证后另立 plan 决定去留）
- agent-core provider——后续阶段
