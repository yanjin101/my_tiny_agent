# DeepSeek Harness workflow 包调研（编排 seam：命令式脚本 + JSON meta）

> 创建日期: 2026-08-14 00:09
> 场景: 用户要求后台 explore agent 研究 dsh `packages/workflow`（四包家族），为本项目 workflow 重构提供参考——本项目已拍板"agent-gateway 本地委派网关 + capability 声明式封装"，需要理解 dsh workflow 的职责边界、抽象模型、纯控制面定位，判断可借鉴点。探索 agent-152 产出结论 + 证据，主 agent 落盘。

## 一句话定位

**dsh workflow 是"模型编写编排脚本、扇出子 agent 的可选能力 seam"**——`ctx.workflowEngine` 服务 + run 词汇表 + `workflow/*` 事件，非 core 六包；按 bash seam 形状分 Service Definition / Provider / Consumer 三层，一 context 一引擎（引擎是部署替换品，非共存）。主包 `@deepseek-ai/dsh-workflow`，四包家族：`workflow`（seam 定义）/ `workflow-worker-thread`（引擎）/ `tool-workflow`（模型面消费）/ `tool-ralph`（固定 Ralph 流程工具）。

## 调研信息

- **来源**：deepseek-harness `packages/workflow/`（研究源码区 `D:/learn/agent/deepseek-harness/`，仓库 master `47f9438` v0.1.0-rc.5，与 dsh 总架构报告同源）
- **调研日期**：2026-08-14
- **方法**：后台 explore agent（agent-152）只读研究，结论 + 证据（文件:行号 + 原文摘录）
- **前置背景**：dsh 总架构报告（`research/2026-08-13-2301-deepseek-harness.md`）已覆盖——dsh = Cordis 插件运行时 + 外接评测；core 六包 = session/system-prompt/tools/agent/agent-loop/scope；steer = next-step 注入原语；goal = 状态机 + round 计数。本报告聚焦 workflow 包本身。

## 六个维度（源码证据）

### 1. workflow 包是什么

**结论**：可选能力 seam（非 core）。依赖（peerDependencies，workflow/package.json:39-46）：`dsh-agent / dsh-brand / dsh-invariants / dsh-llm / dsh-session / cordis`——**无 goal、无 agent-loop**（agent-loop 只出现在 worker-thread 的 devDependencies，供测试）。

证据：
- `packages/workflow/workflow/package.json:3` — `"description": "Workflow capability seam: ctx.workflowEngine service, run vocabulary, and workflow/* events"`
- `docs/subsystems/workflow.md:5` — "Like [subagent](subagent.md) it is **one optional capability, not part of the agent loop**… Like bash, it permits ONE engine implementation per context… no named-provider registry"

### 2. 抽象模型：命令式脚本 + JSON meta 双件套

**结论**：**命令式脚本（模型写的 JS）+ JSON 数据 meta 双件套**——不是声明式 DSL、不是配置；`WorkflowMeta`（声明身份/展示）与 `script` body（命令式控制流）分离，meta 只做 shape 校验**永不求值**。与 agent-loop 关系：不在 loop 内，由父 agent 经工具调用，workflow 反过来驱动子 agent 扇出。

证据：
- `workflow/README.md:5` — "The seam defines the script, run, result, error, and event contracts; an engine decides how to isolate and execute the script."
- `workflow/src/types.ts:40-45` — "The script's identity block, provided as plain JSON data alongside the script body… validated by the engine before the body runs… The field vocabulary matches the Claude Code dynamic-workflows meta block."
- 核心类型：`WorkflowEngine.start(request): WorkflowRun`（index.ts:157-168）；`WorkflowStartRequest { meta, script, args?, subagentProvider?, maxTotalAgents?, parent, signal? }`；`WorkflowRun { id, meta, result, cancel(reason?), dispose() }`；`WorkflowResult { value, stopReason, error?, agentsStarted }`，stopReason = `'completed' | 'cancelled' | 'error'`（types.ts:63, 72-87）
- 设计动机 `.agents/notes/implemented/feature/2026-07-05-dynamic-workflows.md:9` — "the script — not the conversation — holds the loop, the branching, and the intermediate results"（对比旧方式：每次中间结果落父上下文、每步一次模型 round-trip）

### 3. 执行模型：脚本任意控制流，五钩子，无审批/无暂停/无整体超时

**结论**：脚本任意控制流（JS + top-level await，末尾 `return <json-value>`），内置 `agent/parallel/pipeline/phase/log` 五钩子；**无人类审批、无暂停/恢复、无整体超时**；错误处理是 `WorkflowError.fatal` 二分纪律 + `result` 永不 reject；取消/处置有界（grace 强制终结）。

证据：
- 并行/流水线：`workflow-worker-thread/README.md:31-32` — "`parallel(thunks)` runs thunks under the configured concurrency limit"、"`pipeline(items, ...stages)` passes `(previous, item, index)` without a cross-stage barrier"；失败语义 docs/subsystems/workflow.md:116 — per-item `null` 保留给子 agent 失败
- 无审批/等待：worker README:35 — "**No timers, filesystem API, or Node globals are intentionally injected**"（钩子面只有 5 个，无 wait/ask 类）
- 无暂停/恢复：workflow/README.md:56 — "**No journaling or resume** — scripts, child progress, and intermediate values are not checkpointed"
- 无整体超时：agent note:63 — wall-clock timeout 是 background redesign 的 policy knob（当前 deferred）
- 限时/限流（worker README Config 表:77-84）：`syncTimeoutMs 5000`（脚本初始同步切片 VM 超时）、`disposeGraceMs 5000`（取消后有界终结）、`maxConcurrentAgents / maxTotalAgents 1000 / maxItemsPerCall 4096`
- 错误纪律：README:33-34 — "Fatal errors always escape `parallel()` and `pipeline()`"；"A child that resolves normally with a non-completed stop reason is not an infrastructure exception: `agent()` returns `null`"
- 取消：README:59 — "`WorkflowRun.cancel()` records the first reason… aborts the one signal shared by every pending and published child… If the run remains unsettled at the deadline, the host resolves it as cancelled… and terminates the worker."

### 4. 与 goal / 子 agent / session 的关系

**结论**：**不用 goal 系统**（全家族 grep "goal" 仅 tool-ralph 出现，且是明确对照——"长跑归 goal、有界委派归 workflow"）；子 agent 经 subagent seam（`ctx.subagents` / `SubagentRuntime.start`），`parent` 必填、provider 路由对脚本不可见；session 侧由 tool-workflow 把 run 事实投影为 4 个 log-only 持久事件。

证据：
- 与 goal 边界：`tool-ralph/src/index.ts:184` — "Ordinary long-running same-session work belongs to goal tools."；:410 — "Use same-session goal tools for ordinary long-running objectives, and plain subagents or workflows for bounded delegation and fan-out."（**workflow = 有界一次性委派/扇出，goal = 同 session 长跑**）
- 子 agent：`workflow-worker-thread/README.md:5` — "child agents remain on the host and are reached through `ctx.subagents` over a typed host/worker protocol"；docs/subsystems/workflow.md:13 — "`parent` is REQUIRED — every child the script starts is attributed to it, and cwd, lineage, and depth pass through the subagent seam."；provider 政策对脚本不可见（README.md:17 — "`subagentProvider` optionally routes every child in that run **without exposing provider choice to the script**"）
- session 记录：`tool-workflow/src/types.ts:41-63` 声明四个事件 `tool-workflow/run-start / agent-start / agent-end / run-end`；docs/subsystems/workflow.md:124 — 按 `runId + seq` 配对，run-end 只在结果已知后写；**观察记录，不控制执行**

### 5. 是否"纯控制面"

**结论**：**是纯编排，不做业务执行**。脚本钩子面只有 agent/parallel/pipeline/phase/log，无 shell/fs/网络/timer；一切实际执行下放到 host 侧子 agent（子 agent 自己有完整工具面）。控制权归 run holder，观察者只能拿数据快照——正是"管理者与执行者之间的状态机"形态（用户关心的定位）。

证据：
- `workflow-worker-thread/README.md:35` — "No timers, filesystem API, or Node globals are intentionally injected"
- `docs/subsystems/workflow.md:120` — "The `workflow/*` events are **observe-only** emits carrying DATA SNAPSHOTS: every payload starts with `WorkflowRunInfo` (id + meta), never the live `WorkflowRun`, so a subscriber cannot gain `cancel`/`dispose`"
- `workflow/README.md:15` — "A run is holder-owned… The holder must call `dispose()` on every path"
- nuance：引擎（worker-thread）自己会执行 JS 脚本，但那是"执行编排脚本"；业务动作 100% 由 `agent()` 委托给 subagent 提供者

### 6. 权威文档链

`packages/workflow/README.md`（家族地图）→ `docs/subsystems/workflow.md`（子系统规格）→ `.agents/notes/implemented/feature/2026-07-05-dynamic-workflows.md`（Problem/Decision/Deferred/Alternatives 完整决策记录）。

## 与本项目对比 + 借鉴

**对比**：本项目 workflow = skill 文档（SKILL.md）+ 阶段文件 + LLM 自觉；dsh workflow = **可执行脚本**（命令式控制流持有循环/分支/中间值）+ JSON meta（身份/展示），引擎负责隔离执行与生命周期，事件供观察。核心差异：**dsh 把"流程"从文档变成代码，把"意图"与"执行"分离**。

### 可借鉴（5）

1. **meta（声明）与 body（执行）分离**——meta 只 shape 校验、永不求值——正好对应本项目 capability 声明式封装：`name/description/whenToUse/phases` 即声明面，子 agent 委派即执行面
2. **脚本持有中间结果，不进父上下文**（agent note:9）——本项目 round 间状态靠文档/上下文传递，可借鉴"编排层收中间值、只回传最终 JSON + agentsStarted 计数"
3. **fatal/null 二分错误纪律**（README:33-43）——拼写/上限类错误必须致命穿透、普通子 agent 失败返回 null 由脚本处理——防"accepted-then-ignored failure"，与项目确定性工程思路一致
4. **控制权/观察权分离**——holder-owned run + observe-only 快照事件（无 value、无 cancel 权）——与项目 e2e-supervision（主 agent 观测者不介入）哲学吻合；事件载荷 id+meta 快照可照搬到 trace/观测面
5. **引擎可替换的 seam 形状**（Definition/Provider/Consumer，一 context 一引擎）——"一切皆插件"落地形态：后端从 kimi CLI 换成 agent-core，工具面不变（与 agent-gateway 的 DelegationProvider 同构）

### 不适用（5）——实为 goal/workflow 职责边界澄清（2026-08-14 用户纠偏，勿混为一谈）

> **用户拍板（2026-08-14）**：这 5 点不是"不适用"——它们**本质上就是 goal 和 workflow 的区别**。dsh 的边界（tool-ralph 源码）正是用户想要的：**workflow = 有界一次性委派/扇出（纯编排控制面），goal = 同 session 长跑**。以下 5 点中属于"长跑/后台/恢复/审批"的，都是 **goal 的职责**，不是 workflow 的缺陷；workflow 本来就不该有它们。**goal 在本项目只是 openhands-client 的一个 API（goal 命令封装），不是本项目的全部架构概念**——不能用 goal 的需求去否定 workflow 的设计。

1. **worker thread/vm 隔离**——dsh 自声明"not a security boundary"（worker README:13）；本项目后端是进程外 CLI（kimi），**无需 vm**——这不是 workflow 职责，是执行环境选择
2. **无后台收集/无 journaling/resume**——**属 goal 职责**（同 session 长跑需要后台 + 恢复语义）；workflow = 有界一次性委派，前台 holder-owned、一次 await 是它的正确形态
3. **脚本无 human-in-the-loop**（无审批/等待输入钩子）——审批等待点属 **goal/被管会话职责**（本项目三分屏/人类观察在 goal 闭环）；workflow 是编排层，不掺交互
4. **无整体 wall-clock 超时**——**属 goal 职责**（长跑熔断）；workflow 有界委派自带 deadline（sync/grace 限时），够用
5. **"模型写 JS 脚本"的信任前提**（agent note:27 "same trust as the model's bash access"）——本项目已拍板 **capability 声明式 + 确定性执行**，比让 LLM 自由写 JS 更稳；脚本形态可改为"capability 声明 + 确定性 step 列表"（meta/body 分离思想保留，body 从自由 JS 换成声明式编排）

## 结论 + 对本项目的落地启示

**一句话**：**dsh workflow 就是本项目 workflow 重构的目标方案**（用户 2026-08-14 拍板）——"流程 = 纯编排控制面（meta 声明 + 控制流执行）+ 引擎可替换 seam"，重构方向直接照此设计；capability 声明式（agent-gateway 已落地）提供确定性执行底座，补 dsh 缺失的确定性（模型不写自由 JS，改声明式 step 编排）。

**重构方案的三个支柱**：
1. **meta/body 分离**：meta = workflow 声明（阶段/步骤/判据），body = 执行（确定性 step 列表 + capability 委派）——agent-gateway 的 capability 声明已示范 meta 形态
2. **纯编排控制面**：workflow 只做编排（阶段路由/委派扇出/结论归集），不做业务执行（业务 = 子 agent 的 capability 委派）——对齐 dsh"脚本持有循环/分支/中间值，子 agent 干活"
3. **观察权/控制权分离**：observe-only 快照事件（id+meta，无 cancel 权）——主 agent 观测委派子 agent，不介入执行（与 e2e-supervision 哲学同源）

**与 agent-gateway 的关系**：agent-gateway = workflow 的执行底座（DelegationProvider 委派子 agent + capability 声明）；workflow 重构 = 在这底座之上的编排层——两者正交，先底座后编排。

（源码在研究源码区 `deepseek-harness/packages/workflow/`，master `47f9438` v0.1.0-rc.5；报告内所有证据路径为该仓库内相对路径。）
