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
| `workflow run` | CLI 子命令 | `--file`（必填，声明路径）/ `--step`（可选，起始步骤）/ `--timeout-ms`（可选） | 执行 workflow；输出 `{status:"ok",data:{ok,meta,steps,stopReason}}` 或 `{status:"error",code,message}` |
| `workflow list` | CLI 子命令 | 无 | 列出 workflows/ 声明的 workflow（name/description/步骤数） |
| `workflow help` | CLI 子命令 | `--json` | CLIHelpResponse 契约（version/cli/description/commands+params） |

> 未知端点 → 拒绝（registry 未注册即报 ERR_WORKFLOW_UNKNOWN_CMD）。**裸能力 wrap**：声明路径经 `--file` 注入，workflow 声明文件路径由内部定位。

## workflow 声明（核心概念）

workflow 声明 = md 文件（`src/workflow/workflows/{name}.md`）：

- **meta**（frontmatter）：`name` / `description` —— 身份/展示，只 shape 校验永不求值（dsh 原则）
- **body**（步骤列表）：`## step: {id}` 块 —— `capability`（委派 capability 服务的 capability 名）/ `task`（任务书）/ `judge`（判据：file/grep/cmd 确定性 或 judge 委派验证）/ `pass → next|done` / `fail → retry(N)|abort`

新增 workflow = 新增 .md 文件，不改代码。

## 判据表达式（确定性 + judge）

| 判据 | 语法 | 语义 |
|------|------|------|
| 文件存在 | `judge: file: <相对路径>` | 文件存在（**目录不算**，`isFile()` 判定）= pass |
| grep 命中 | `judge: grep: <pattern> <path>` | 内容匹配 = pass |
| 命令退出码 | `judge: cmd: <命令>` | 退出码 0 = pass |
| LLM 验证 | `judge: judge: <capability>` | 委派 capability 服务验证；外层通道 ok 后**二次解析子 agent 裁决 JSON `{ok, reason}`**（ok=true → pass；ok=false → fail；裁决契约破坏（空/非 JSON）= fatal 穿透） |

> 判据确定性优先（可机检可调试）；judge 仅覆盖确定性无法表达的动态判断（对齐项目"确定性工程 × Agent 混合驱动"）。

## 模块间接线（谁连谁）

```text
主 agent
  └─ bash 后台拉起 → workflow CLI（bin.js → main.ts → cli.ts → registry.ts）
      ├─ run    → workflow-loader（读 workflows/*.md）→ workflow-executor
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
