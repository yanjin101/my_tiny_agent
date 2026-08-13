# workflow 编排层（开发流程可执行化）规格

> 创建日期: 2026-08-14 00:45
> 场景: develop-workflow（skill 文档 + 阶段文件 + LLM 自觉）依赖主 agent 记忆与自觉执行，流程混乱难防。用户拍板"dsh 的 workflow 就是我想要的 workflow 的重构方案"——把开发流程改造成可执行 workflow 声明（meta + 声明式步骤，执行器确定性推进）。
> 更新（2026-08-14, plan 44）：**委派通道决策被推翻**——原"复用 agent-gateway（plan 42 执行底座）"已被用户拍板取代：agent-gateway 迁入 capability/runtime/（见 `specs/modules/capability.md` 决策表），workflow 委派 = 同进程 `ctx.capabilities.delegate()`。本文档正文的 agent-gateway 引用均指历史决策，实际以 capability 服务为准。

## 业务场景

**把开发流程（orient/design/implement/test/verify 阶段）从"skill 文档 + LLM 自觉"变成"可执行 workflow 声明 + 确定性执行器"**——workflow 声明描述阶段步骤（每步 = capability 委派 + 判据 + 分支），`workflow` CLI 确定性推进：加载声明 → 逐步骤委派子 agent → 判据检查 → 分支路由。流程不再靠主 agent 记忆，而是机器可执行、可机检、可观察。

## 功能范围

### 什么要做

1. **`src/workflow/` 编排层模块**（新建）：workflow 声明加载器 + 执行器 + 判据引擎 + CLI
2. **`workflow` CLI**（CLI Harness 标准）：`run --file <声明>` / `list` / `help --json`——加载声明 → 逐步骤推进 → 委派 capability 服务 → 判据检查 → 分支路由；输出结构化进度/结论 JSON
3. **workflow 声明格式**：md（frontmatter meta：name/description + body：声明式步骤列表）——dsh meta/body 分离（meta 只 shape 校验永不求值）；步骤 = capability 委派 + task + 判据 + 分支
4. **判据引擎（确定性 + 可选 judge）**：
   - 确定性判据（可机检）：文件存在 / grep 命中 / 命令退出码（如 `check --strict` 绿）
   - 可选 judge：委派验证 capability（capability 服务）做 LLM 验证裁决（动态判断留 agent）
5. **分支路由**：每步 pass → next / fail → retry(N) → abort；支持线性阶段 + 条件分支（如测试失败 → bug-fix-workflow）
6. **纯编排控制面**：workflow 只做编排（委派 + 判据 + 路由），不直接执行业务（业务 = 子 agent capability 委派）；委派走 capability 服务（同进程 `ctx.capabilities.delegate`）
7. **第一个 workflow 实例：develop**（orient/design/implement/test/verify 五步声明）——把 develop-workflow skill 阶段声明化，验证引擎闭环

### 什么不做（Out of Scope，必填）

- **不做**：通用 workflow 引擎先行（用户拍板目标 = 开发流程可执行化，不是通用引擎）；引擎 + 多实例一次到位（工程量最大，本次只做 develop 一个实例验证闭环）
- **不做**：自由 JS 脚本 body（dsh 原版——信任前提高，与 capability 确定性方向矛盾）；不做受限 DSL（声明式步骤够用）
- **不做**：goal 集成（后台长跑/恢复/审批/整体超时）——那些是 goal 职责（openhands-client 的 goal API），不是 workflow 职责；workflow = 有界一次性委派
- **不做**：替换/删除现有 develop-workflow skill（它是知识源/规范，workflow 实例是它的可执行化投影——两存并行，实例落地验证后另立 plan 决定去留）
- **不做**：human-in-the-loop 审批等待点（三分屏/人类观察在 goal 闭环，workflow 编排层不掺交互）
- **不做**：capability 模块改造（它已够用——ctx.capabilities 服务 + runtime 委派，workflow 是它的消费方）

## 约束

- 复用 capability 服务作为唯一委派通道（不 import capability 的 runtime/ 与 openhands-client/openhands-mcp——模块边界 check 强制）
- workflow 执行 = 独立进程（workflow CLI），跑完退出；不常驻
- 判据确定性优先：能机器判的（文件/grep/退出码）不用 judge；judge 仅用于确定性无法覆盖的动态判断（spec 质量等）
- 目录/文件名不用 `agent_runtime`（术语表禁用）；workflow 模块名避免与 skill 概念混淆（术语表登记）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 重构目标 | 开发流程可执行化（develop-workflow 阶段 → 可执行 workflow 声明） | AskUserQuestion 拍板"开发流程可执行化（推荐）"；用户原始诉求："当前的workflow skill依赖大模型自觉 哪怕消费分级 渐进式加载 也难以避免混乱" | §业务场景 |
| 模块落点 | 新建 `src/workflow/`（编排层）+ 复用 `src/agent-gateway/`（执行底座） | AskUserQuestion 拍板"新模块 src/workflow/（推荐）"；职责分离：编排 vs 委派；排除扩展 agent-gateway（混淆两职责） | §功能范围 1 |
| body 形态 | 声明式步骤（meta + 步骤列表，执行器确定性推进） | AskUserQuestion 拍板"声明式步骤（推荐）"；确定性最强，与 capability 体系无缝；排除自由 JS（信任前提）与受限 DSL | §功能范围 3 |
| 判据形态 | 确定性 + 可选 judge（混合驱动） | AskUserQuestion 拍板"确定性 + 可选 judge（推荐）"；对齐"确定性工程 × Agent 混合驱动"：确定性兜底（文件/grep/退出码），动态判断留 agent | §功能范围 4 |
| 执行器入口 | `workflow` CLI（CLI Harness 标准），内部调 agent-gateway | AskUserQuestion 拍板"workflow CLI（推荐）"；职责分离：workflow=编排，agent-gateway=委派 | §功能范围 2 |
| 重构蓝本 | dsh workflow 模型（meta/body 分离 + 纯编排 + 观察权/控制权分离 + fatal/null 二分 + seam） | 用户拍板："dsh的workflow就是我想要的workflow的重构方案"（研究报告 2026-08-14-0009） | §功能范围 6 |
| goal/workflow 边界 | workflow = 有界一次性委派/扇出；goal = 同 session 长跑（后台/恢复/审批） | 用户纠偏："这五点不适用本质上就是goal和workflow的区别 不要混为一谈 goal只是本项目的openhand client的一个api 不是本项目的全部" | §Out of Scope + 术语表 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **workflow CLI** 上测试（单接缝覆盖全部原始目标）：
- 声明解析/装配（meta/body 分离、步骤校验、分支引用完整性）
- 判据引擎求值（文件存在/grep/命令退出码 + judge 委派）
- 分支路由（pass→next / fail→retry/abort）
- CLI 契约（`help --json` CLIHelpResponse）
- 委派集成（mock capability 服务 `ctx.capabilities.delegate`——不真实调 kimi）

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 重构目标 | 开发流程可执行化 / 通用引擎先行 / 引擎+实例一次到位 | **开发流程可执行化** | 用户原始诉求 = 解决 workflow 靠 LLM 自觉的混乱；通用引擎范围大（要设计任意任务模型），引擎+实例工程量最大；本次只把 develop-workflow 阶段声明化验证闭环 |
| 2 | 模块落点 | 新建 src/workflow/ / 扩展 agent-gateway | **新建 src/workflow/** | 编排 vs 委派两职责分离（dsh seam 思想：workflow 引擎可替换、委派 provider 可替换）；扩展 agent-gateway 会混淆"委派一个子 agent"与"跑一个流程" |
| 3 | body 形态 | 声明式步骤 / 受限 DSL / 自由 JS（dsh 原版） | **声明式步骤** | 用户已拍板 capability 声明式 + 确定性执行（plan 42 方向）；自由 JS 信任前提高（"same trust as the model's bash access"——dsh agent note:27）；受限 DSL 收益不明确（声明式步骤够表达阶段/委派/判据/分支） |
| 4 | 判据形态 | 确定性+可选 judge / 纯确定性 / 纯 LLM judge | **确定性+可选 judge** | 项目确定性工程×混合驱动：不能出错的环节（流程推进/文件检查）用确定性（可机检可调试），动态判断（spec 质量等模糊环节）留 judge；纯确定性覆盖不了 spec 质量，纯 LLM 判据随机性大 |
| 5 | 执行器入口 | workflow CLI / 扩展 agent-gateway CLI | **workflow CLI** | CLI Harness 标准统一；workflow 是 agent-gateway 的消费方（编排层在上，委派层在下），独立 CLI 职责清晰 |
| 6 | 与 goal 边界 | workflow 含长跑能力 vs 严格分离 | **严格分离** | 用户纠偏：5 点"不适用"本质是 goal 职责（后台/恢复/审批/整体超时），workflow = 有界一次性委派；goal 只是 openhands-client 一个 API，不掺 workflow 设计 |

## 接口定义

### workflow CLI（CLI Harness 标准，`help --json` 满足 CLIHelpResponse 契约）

```
workflow run --file <声明路径> [--step <起始步骤>] [--timeout-ms <ms>]
workflow list
workflow help --json
```

- `run`：加载声明 → 从起始步骤（默认第一个）逐步骤推进 → 委派 capability 服务（`ctx.capabilities.delegate`）→ 判据检查 → 分支路由；输出结构化进度（每步状态）+ 最终结论 JSON
- `list`：列出声明的 workflow（name/description/步骤数）
- `help --json`：CLIHelpResponse 契约

### workflow 声明格式（md：frontmatter meta + body 步骤列表）

```markdown
---
name: develop
description: 开发流程（阶段化可执行）
---
# workflow: develop

## step: orient
- capability: coder       # 委派 agent-gateway 的 capability（当前复用 coder；后续可建 orient-coder）
- task: 实例化 + 读模块 agent.md + 委托决策
- judge: file: instance_workflow/develop/{slug}.md       # 确定性判据（文件存在）
- pass → next(design) / fail → retry(3) → abort

## step: design
- capability: coder
- task: 写 spec/design + 用户拍板引用
- judge: cmd: npm run check -- --strict       # 确定性判据（命令退出码）
- pass → next(implement) / fail → abort
```

### 判据表达式（确定性 + judge）

- 文件存在：`file: <相对路径>`
- grep 命中：`grep: <pattern> <path>`
- 命令退出码：`cmd: <命令>`（退出码 0 = pass）
- LLM judge：`judge: <capability 名>`（委派验证 capability；外层通道 ok 后**二次解析子 agent 裁决 JSON `{ok, reason}`**——ok=true → pass，ok=false → fail，裁决契约破坏（空/非 JSON）= fatal 穿透，2026-08-14 审查处置）

### provider 关系

- workflow 编排层 → agent-gateway（DelegationProvider）→ 子 agent 执行；两层 seam 各自可替换（workflow 引擎 / 委派 provider）

## 成功标准

1. `workflow run --file <develop 声明>` 能跑通：逐步骤推进（mock agent-gateway 验证委派 + 判据 + 分支路由），返回结构化进度/结论 JSON
2. 声明解析正确：meta/body 分离、步骤校验（capability 存在/task 必填/分支引用完整）
3. 判据引擎：文件存在/grep/命令退出码三类确定性判据正确求值；judge 判据委派验证 capability
4. 分支路由：pass→next / fail→retry(N)→abort 正确（含 retry 次数上限）
5. `help --json` 满足 CLIHelpResponse 契约（cli-contract check 通过）
6. develop 实例声明落盘（orient/design/implement/test/verify 五步）——阶段即步骤，每步委派 + 判据 + 分支
7. 测试全绿 + `npm run check -- --strict` 全绿 + 术语表登记 workflow 词条

## 待办/开放问题

- 2026-08-14：workflow 声明文件放哪（`src/workflow/workflows/`？）——design 定
- 2026-08-14：develop 实例各步骤的 capability 名（orient-coder/design-coder 等是否都建 capability 声明，还是复用 coder）——design 定
- 2026-08-14：判据表达式语法细节（`file:`/`grep:`/`cmd:`/`judge:` 前缀格式）——design 定
