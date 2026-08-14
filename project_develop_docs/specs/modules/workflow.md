# workflow 编排层（开发流程可执行化）规格

> 创建日期: 2026-08-14 00:45
> 场景: develop-workflow（skill 文档 + 阶段文件 + LLM 自觉）依赖主 agent 记忆与自觉执行，流程混乱难防。用户拍板"dsh 的 workflow 就是我想要的 workflow 的重构方案"——把开发流程改造成可执行 workflow 声明（meta + 声明式步骤，执行器确定性推进）。
> 更新（2026-08-14, plan 44）：**委派通道决策被推翻**——原"复用 agent-gateway（plan 42 执行底座）"已被用户拍板取代：agent-gateway 迁入 capability/runtime/（见 `specs/modules/capability.md` 决策表），workflow 委派 = 同进程 `ctx.capabilities.delegate()`。本文档正文的 agent-gateway 引用均指历史决策，实际以 capability 服务为准。
> 更新（2026-08-14, plan 45）：**委派注入任务实例上下文**——研究两个模块（develop-workflow skill + capability）+ dsh 源码取证（agent-161）后确认：协同机制 80% 就位，缺"任务实例上下文的确定性接线"（develop.md task 是通用模板文本，子 agent 不知道具体是哪个 plan/模块）。三决策拍板：① CLI `--instance` 显式传参注入 ② workflow step `inputs:` 声明业务文件路径列表 ③ workflow 层 delegate 前 capability 能力前提断言。见 §功能范围 8-10 / §核心决策 7-9 / §接口定义。
> 更新（2026-08-14, plan 48）：**step 类型化（判据门禁混合型）**——端到端验证闭环后用户发现"插件覆盖开发流程"三缺口，选缺口 3（强制主 agent 走 workflow 链路）。对齐暴露根本矛盾：develop.md 现五步全委派 coder，但 orient/design/test/verify 实际是主 agent 职责（spec 要用户拍板）——语义错位。三决策拍板：① 显式 `- type: self|delegate` 字段（delegate 时 capability 必填，self 无）② self 纯门禁（完全跳过委派，只跑 judge 判据，不绿 → fail/abort 不前进）③ skill 降级知识源 + workflow 负责阶段推进强制。见 §功能范围 11-12 / §核心决策 10-12 / §接口定义。
> 更新（2026-08-14, plan 49）：**`--step` 单步门禁**——plan 48 落地时发现 `--step` 现状 = 起始步骤（会沿 next 链连锁跑到 done，每阶段全跑很重）。用户拍板：`--step <阶段>` 只验证该步判据，不连锁跑后续——主 agent 干完一阶段跑一次门禁，轻量。见 §功能范围 13 / §核心决策 13 / §接口定义。
> 更新（2026-08-14, plan 50）：**声明变量 `{instance_file}`**——workflow 声明支持 `{instance_file}` 变量（run `--instance` 传的实例文件路径），判据/步骤可引用（如 orient 判据 `file: {instance_file}` 验证当前任务实例文件存在，解决 plan 43 硬编码旧文件局限）；只加这一个变量（最小面，不做通用变量机制）。见 §功能范围 14 / §核心决策 14 / §接口定义。
> 更新（2026-08-14, plan 51）：**judge 判据绝对路径支持**——judge-engine 的 file/grep 判据 `isAbsolute(path)` 判定：绝对路径直接用（不 join），相对路径 join(cwd, path)（现状）；plan 50 的 toJudgePath 变通删除（judge-engine 支持绝对路径后不再需要绝对→相对转换）——修复 `--instance` 跨盘绝对路径假阴性。见 §功能范围 15 / §核心决策 15 / §接口定义。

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
8. **任务实例上下文注入（plan 45）**：`workflow run --instance <实例文件路径>` 显式传参——执行器读实例文件（`instance_workflow/develop/{slug}.md`），把任务关键信息（当前阶段/判据/关键决策/plan 引用）注入到委派 task，子 agent 拿到"具体是哪个 plan/模块"的确定性上下文（不再靠 task 模板文本猜）
9. **step `inputs:` 业务文件声明（plan 45）**：workflow step 增加 `inputs:` 字段（业务文件路径列表，如 spec/design/plan 路径）——执行器读这些文件，把内容/路径注入 task；声明即契约，step 独立性可扩展（对齐 dsh"业务文件以数据形式进入，不靠引用自由发挥"）
10. **delegate 前 capability 能力前提断言（plan 45）**：执行器每步委派前校验 capability 声明存在 + 满足 step 需要的契约（如 `judge: judge:` 判据要求 capability 有 outputContract）——不满足 → `ERR_WORKFLOW_CAPABILITY_PREREQ` 明确错误码 fail-loud（对齐 dsh tool-ralph `requireFreshProvider`：委派前断言子 agent 形态满足）
11. **step 类型化（plan 48）**：workflow step 增加显式 `type: self|delegate` 字段——`self` = 主 agent 步骤（**纯门禁**：完全跳过委派，只跑 judge 判据 file/grep/cmd/judge，不绿 → fail/abort 不前进）；`delegate` = 委派 capability（capability 必填，委派 + 判据）。向后兼容：无 type 字段默认 delegate（存量声明不破）
12. **develop.md 五步按真实职责标注类型（plan 48）**：orient/design/test/verify = `self`（主 agent 干：认领 plan/写 spec/验收/提交决策——judge 判据门禁），implement = `delegate`（委派 coder）——主 agent 每阶段干完跑 `workflow run --file develop --step <阶段>`，判据不绿不前进（强制流程，skill 降级知识源）
13. **`--step` 单步门禁（plan 49）**：`run --step <阶段>` 只验证该步判据（self 纯门禁跑 judge / delegate 委派+判据），跑完即停**不沿 next 链连锁跑后续**——主 agent 干完一阶段跑一次门禁，轻量；缺省（无 --step）保持现状从第一步连锁跑到 done（向后兼容）
14. **声明变量 `{instance_file}`（plan 50）**：workflow 声明支持 `{instance_file}` 变量（run `--instance` 传的实例文件路径）——判据/步骤可引用（如 orient 判据 `file: {instance_file}`）；**只加这一个变量**（最小面解决 orient 判据 slug 化，不做通用变量机制）；无 --instance 时引用 `{instance_file}` 的判据报错（变量未绑定 fail-loud）
15. **judge 判据绝对路径支持（plan 51）**：judge-engine 的 file/grep 判据 `isAbsolute(path)` 判定——绝对路径直接用（不 join），相对路径 join(cwd, path)（现状）；plan 50 toJudgePath 变通删除（绝对→相对转换不再需要）——修复 `--instance` 跨盘绝对路径假阴性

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
| 任务实例注入方式（plan 45） | CLI `--instance <实例文件路径>` 显式传参 | AskUserQuestion 拍板"CLI --instance 显式传参（推荐）"——run 时传当前任务实例文件路径，执行器读该文件把关键信息注入 task；显式、无约定、可追溯；排除"约定路径自动发现"（多任务并发可能选错）与"两者都要"（实现面大） | §功能范围 8 |
| inputs 字段语义（plan 45） | workflow step `inputs:` = 业务文件路径列表（声明式接线） | AskUserQuestion 拍板"step 声明路径列表（推荐）"——执行器读这些文件把内容/路径注入 task；声明即契约、扩展性好；排除"实例文件驱动"（step 独立性弱）与"先不加 inputs"（接线不完整） | §功能范围 9 |
| 能力前提校验层（plan 45） | workflow 层 delegate 前断言（capability 存在 + 满足 step 契约） | AskUserQuestion 拍板"workflow 层 delegate 前断言（推荐）"——改动小、职责对齐编排者；不满足 → ERR_WORKFLOW_CAPABILITY_PREREQ fail-loud；排除"capability 声明 requires 字段"（改 capability 三处）与"两层都要"（实现面最大） | §功能范围 10 |
| step 类型语法（plan 48） | 显式 `- type: self|delegate` 字段——delegate 时 capability 必填，self 无 capability | AskUserQuestion 拍板"显式 type 字段（推荐）"——显式、语义清晰、校验严格；排除"capability 可空隐式"（忘记写 capability 时静默变 self，歧义） | §功能范围 11 |
| self 步骤语义（plan 48） | self 纯门禁——完全跳过委派，只跑 judge 判据，不绿 → fail/abort 不前进 | AskUserQuestion 拍板"self 纯门禁（推荐）"——职责清晰（主 agent 步骤只验证不委派）；排除"self 可带委派"（同一个活两个人干，语义重复） | §功能范围 11 |
| skill 关系（plan 48） | skill 降级知识源（怎么写细则）+ workflow 负责阶段推进强制（每阶段跑 step 判据门禁） | AskUserQuestion 拍板"skill 知识源 + workflow 强制（推荐）"——两存并行职责分工明确；排除"skill 现状不变"（强制效果弱，主 agent 仍可绕开） | §功能范围 12 |
| --step 单步门禁（plan 49） | `run --step <阶段>` 只验证该步判据，不连锁跑后续（跑完即停）；缺省连锁跑到 done（向后兼容） | 用户拍板"A 单步门禁（推荐）"——plan 48 落地时发现 --step 现状 = 起始步骤连锁跑到 done，每阶段全跑很重；单步门禁 = 主 agent 干完一阶段跑一次轻量门禁 | §功能范围 13 |
| 声明变量范围（plan 50） | 只加 `{instance_file}` 变量（当前任务实例文件路径）；不做通用变量机制 | AskUserQuestion 拍板"只加 instance_file（推荐）"——最小面够 orient 判据用；通用变量机制范围大超出当前需求 | §功能范围 14 |
| 绝对路径判定（plan 51） | judge-engine file/grep 判据 `isAbsolute(path)` 判定——绝对直接用（不 join），相对 join(cwd, path)（现状） | AskUserQuestion 拍板"isAbsolute 判定（推荐）"——最小改语义清晰；排除显式标记语法（改声明语法复杂化） | §功能范围 15 |
| toJudgePath 处置（plan 51） | 删除 toJudgePath 变通（plan 50 绝对→相对转换——judge-engine 支持绝对路径后不再需要） | 用户拍板"删除"——双重逻辑复杂化没必要；judge-engine 支持绝对路径后变通是死代码 | §功能范围 15 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **workflow CLI** 上测试（单接缝覆盖全部原始目标）：
- 声明解析/装配（meta/body 分离、步骤校验、分支引用完整性、**inputs 路径解析（plan 45）**）
- 判据引擎求值（文件存在/grep/命令退出码 + judge 委派）
- 分支路由（pass→next / fail→retry/abort）
- CLI 契约（`help --json` CLIHelpResponse、**`--instance` 参数注入（plan 45）**）
- 委派集成（mock capability 服务 `ctx.capabilities.delegate`——**断言 task 注入实例/inputs 上下文 + delegate 前能力前提断言触发（plan 45）**，不真实调 kimi）

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 重构目标 | 开发流程可执行化 / 通用引擎先行 / 引擎+实例一次到位 | **开发流程可执行化** | 用户原始诉求 = 解决 workflow 靠 LLM 自觉的混乱；通用引擎范围大（要设计任意任务模型），引擎+实例工程量最大；本次只把 develop-workflow 阶段声明化验证闭环 |
| 2 | 模块落点 | 新建 src/workflow/ / 扩展 agent-gateway | **新建 src/workflow/** | 编排 vs 委派两职责分离（dsh seam 思想：workflow 引擎可替换、委派 provider 可替换）；扩展 agent-gateway 会混淆"委派一个子 agent"与"跑一个流程" |
| 3 | body 形态 | 声明式步骤 / 受限 DSL / 自由 JS（dsh 原版） | **声明式步骤** | 用户已拍板 capability 声明式 + 确定性执行（plan 42 方向）；自由 JS 信任前提高（"same trust as the model's bash access"——dsh agent note:27）；受限 DSL 收益不明确（声明式步骤够表达阶段/委派/判据/分支） |
| 4 | 判据形态 | 确定性+可选 judge / 纯确定性 / 纯 LLM judge | **确定性+可选 judge** | 项目确定性工程×混合驱动：不能出错的环节（流程推进/文件检查）用确定性（可机检可调试），动态判断（spec 质量等模糊环节）留 judge；纯确定性覆盖不了 spec 质量，纯 LLM 判据随机性大 |
| 5 | 执行器入口 | workflow CLI / 扩展 agent-gateway CLI | **workflow CLI** | CLI Harness 标准统一；workflow 是 agent-gateway 的消费方（编排层在上，委派层在下），独立 CLI 职责清晰 |
| 6 | 与 goal 边界 | workflow 含长跑能力 vs 严格分离 | **严格分离** | 用户纠偏：5 点"不适用"本质是 goal 职责（后台/恢复/审批/整体超时），workflow = 有界一次性委派；goal 只是 openhands-client 一个 API，不掺 workflow 设计 |
| 7 | 任务实例注入方式（plan 45） | CLI --instance 显式传参 / 约定路径自动发现 / 两者都要 | **CLI --instance 显式传参** | 用户拍板（AskUserQuestion）；显式传参无约定、可追溯、多任务并发不选错；约定路径自动发现在多实例并发时不可靠；两者都要实现面大 |
| 8 | inputs 字段语义（plan 45） | step 声明路径列表 / 实例文件驱动 / 先不加 | **step 声明路径列表** | 用户拍板（AskUserQuestion）；声明即契约、step 独立可扩展；实例文件驱动使 step 强依赖单一来源（独立性弱）；先不加则接线不完整 |
| 9 | 能力前提校验层（plan 45） | workflow 层 delegate 前断言 / capability 声明 requires 字段 / 两层都要 | **workflow 层 delegate 前断言** | 用户拍板（AskUserQuestion）；改动小、职责对齐编排者（委派前断言子 agent 形态满足，对齐 dsh tool-ralph requireFreshProvider）；capability requires 字段要改 capability 三处；两层都要实现面最大 |

## 接口定义

### workflow CLI（CLI Harness 标准，`help --json` 满足 CLIHelpResponse 契约）

```
workflow run --file <声明路径> [--instance <实例文件路径>] [--step <阶段>] [--timeout-ms <ms>]
workflow list
workflow help --json
```

- `run`：加载声明 → 从起始步骤（默认第一个）逐步骤推进 → **delegate 前 capability 能力前提断言（plan 45）** → 委派 capability 服务（`ctx.capabilities.delegate`，task 注入实例文件/inputs 上下文）→ 判据检查 → 分支路由；输出结构化进度（每步状态）+ 最终结论 JSON
- `--step <阶段>`（plan 48/49）：**单步门禁**——从该步开始执行，跑完即停（**不沿 next 链连锁跑后续**）；该步之前步骤标 skipped；判据不绿 → fail/abort 不前进。缺省（无 --step）= 从第一步连锁跑到 done（向后兼容）
- `--instance`：任务实例文件路径（`instance_workflow/develop/{slug}.md`）——执行器读取，把任务关键信息（阶段/判据/决策/plan 引用）注入每步 task（追加上下文块）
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
- type: self                            # plan 48：主 agent 步骤（纯门禁——只跑判据，不委派；type=self 无 capability 字段）
- task: 实例化 + 读模块 agent.md + 委托决策
- judge: file: {instance_file}       # plan 50：确定性判据（验证 --instance 传的当前任务实例文件存在——变量由 run --instance 绑定）
- pass → next(design) / fail → retry(3) → abort

## step: implement
- type: delegate                        # plan 48：委派步骤（委派 capability + 判据）
- capability: coder
- task: 按 plan 实现代码
- judge: cmd: npm run typecheck
- pass → next(test) / fail → retry(1) → abort

## step: design
- type: self
- task: 写 spec/design + 用户拍板引用
- inputs: [project_develop_docs/specs/template.md, project_develop_docs/designs/template.md]   # plan 45：本步要读的业务文件（通用稳定路径——模板）
- judge: cmd: npm run check -- --strict       # 确定性判据（命令退出码）
- pass → next(implement) / fail → abort
```

- `inputs`（plan 45）：可选字段，业务文件路径列表（相对 cwd）——执行器读这些文件，把内容/路径注入该步 task（追加上下文块）；文件不存在 → `ERR_WORKFLOW_INPUTS_MISSING` fail-loud（声明即契约，缺文件不静默跳过）；元素支持 `'`/`"` 引号包裹（剥首尾引号，路径含空格可显式写引号）
- `type`（plan 48）：可选字段，`self|delegate`——`self` = 主 agent 步骤（纯门禁：跳过委派，只跑 judge 判据；capability 不能出现）；`delegate` = 委派步骤（capability 必填）；**缺省 = delegate**（向后兼容存量声明）
- `judge-timeout-ms`（plan 48）：可选字段，正整数毫秒——步骤声明级 cmd 判据统一超时（仅对 cmd 判据生效；优先级 **步骤级 > 判据级 > 缺省 60s**；npm test/npm run verify 等长命令须显式配置，否则 60s 截断）
- **声明变量 `{instance_file}`（plan 50）**：run `--instance` 传的实例文件路径——判据/步骤/task 均可引用（如 orient 判据 `file: {instance_file}`）；无 --instance 时引用该变量的判据/步骤报错（变量未绑定 fail-loud）
- 实例文件注入：`--instance` 指向的文件内容同样注入每步 task 上下文块（所有步骤共享同一任务实例上下文）
- **分工约定**（plan 45 决策）：`inputs` = 通用稳定业务文件声明（如模板路径）；任务级文件（具体 plan/实例文件）由 `--instance` 注入——不硬编码 plan 编号到 inputs

### 判据表达式（确定性 + judge）

- 文件存在：`file: <相对或绝对路径>`（plan 51：path 绝对直接用、相对 join cwd——`{instance_file}` 跨盘绝对路径可用）
- grep 命中：`grep: <pattern> <path>`（path 绝对直接用、相对 join cwd——plan 51）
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
8. **`--instance` 注入（plan 45）**：`run --instance <实例文件>` 时，每步 delegate 的 task 含实例文件上下文块；缺省不注入（行为兼容旧版）
9. **inputs 接线（plan 45）**：step 声明 `inputs: [...]` 时，delegate 的 task 含业务文件内容/路径上下文块；文件缺失 → `ERR_WORKFLOW_INPUTS_MISSING` fail-loud
10. **能力前提断言（plan 45）**：step.capability 声明不存在 → `ERR_WORKFLOW_CAPABILITY_PREREQ`；`judge: judge:` 判据要求 capability 有 outputContract，缺失 → 同码 fail-loud（不进入委派）
11. **step 类型化（plan 48）**：`type: self` 步骤完全跳过委派只跑判据（不绿 → fail/abort）；`type: delegate`（或缺省）委派 + 判据；无 type 字段的存量声明默认 delegate（回归不破）
12. **develop.md 五步类型标注（plan 48）**：orient/design/test/verify = self（judge 保留）+ implement = delegate coder——主 agent 每阶段跑 `--step <阶段>` 判据门禁，不绿不前进
13. **--step 单步门禁（plan 49）**：`run --step <阶段>` 只跑该步判据/委派，跑完即停不连锁后续；缺省连锁跑到 done（存量回归不破）
14. **声明变量 {instance_file}（plan 50）**：判据 `file: {instance_file}` 验证 --instance 传的实例文件存在；无 --instance 引用该变量 → 报错（fail-loud）
15. **judge 判据绝对路径（plan 51）**：file/grep 判据 path 为绝对路径时直接用（不 join）——`--instance` 跨盘绝对路径 + file 判据正常判定（假阴性消失）；toJudgePath 变通删除（executor 不再绝对→相对转换）

## 待办/开放问题

- 2026-08-14：workflow 声明文件放哪（`src/workflow/workflows/`？）——design 定
- 2026-08-14：develop 实例各步骤的 capability 名（orient-coder/design-coder 等是否都建 capability 声明，还是复用 coder）——design 定
- 2026-08-14：判据表达式语法细节（`file:`/`grep:`/`cmd:`/`judge:` 前缀格式）——design 定
- 2026-08-14（plan 45）：task 注入粒度（实例/inputs 上下文块拼接 vs 模板变量渲染）——design 定（倾向上下文块拼接——简单、无模板引擎）
