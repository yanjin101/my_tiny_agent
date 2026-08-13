# 开发实例：workflow 编排层（开发流程可执行化）

> 创建日期: 2026-08-14 00:40
> 场景: 用户拍板"dsh 的 workflow 就是我想要的 workflow 的重构方案"——把 develop-workflow（skill 文档 + 阶段文件 + LLM 自觉）改造成可执行 workflow 声明（meta + 声明式步骤，执行器确定性推进）。agent-gateway（plan 42）已提供执行底座（DelegationProvider 委派 + capability 声明）。

## 当前阶段

Orient（实例化完成）→ **Spec** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

新建 `src/workflow/` 编排层 + `workflow` CLI：加载 workflow 声明（md：meta + 声明式步骤列表），确定性推进每步——每步委派 agent-gateway 跑 capability 子 agent → 判据检查（确定性 + 可选 judge）→ 分支路由。纯编排不做业务执行。

## 关键决策/上下文（用户拍板，勿重开）

- **重构目标（2026-08-14 拍板）**：开发流程可执行化——把 develop-workflow（orient/design/implement/test/verify 阶段）从 skill 文档变成可执行 workflow 声明；阶段即步骤，每步委派 coder/explore，判据自动化。**不做**通用引擎先行（范围大）、不做引擎+实例一次到位（工程量最大）
- **模块落点（拍板）**：新建 `src/workflow/`（编排层）+ 复用 `src/agent-gateway/`（执行底座，委派子 agent）。职责分离：编排 vs 委派
- **body 形态（拍板）**：声明式步骤（md 声明：meta + 步骤列表，每步一个 capability 委派 + 判据/分支，执行器确定性推进）——确定性最强，与 capability 体系无缝；**不做**自由 JS（dsh 原版，信任前提高）、不做受限 DSL
- **判据形态（拍板）**：确定性 + 可选 judge（混合驱动）——确定性检查（文件存在/grep/check 退出码）兜底，可选 LLM judge 验证裁决；对齐"确定性工程 × Agent 混合驱动"
- **执行器入口（拍板）**：`workflow` CLI（CLI Harness 标准），内部调 agent-gateway 委派子 agent；职责分离：workflow=编排，agent-gateway=委派
- **dsh workflow 模型（研究报告 2026-08-14-0009）**：meta/body 分离（meta 只 shape 校验永不求值）+ 纯编排控制面（脚本持有循环/分支/中间值，子 agent 干活）+ 控制权/观察权分离（holder-owned run + observe-only 快照事件）+ fatal/null 错误二分 + 引擎可替换 seam（Definition/Provider/Consumer）
- **goal/workflow 边界（用户纠偏）**：workflow = 有界一次性委派/扇出（纯编排）；goal = 同 session 长跑（后台/恢复/审批）——那些"不适用点"是 goal 职责，不是 workflow 缺陷。goal 在本项目只是 openhands-client 的一个 API，不掺 workflow 设计

## 本任务判据/验收要点

1. `workflow` CLI（CLI Harness 标准）：run/list/help --json；加载声明 → 逐步骤推进 → 委派 agent-gateway → 判据检查 → 分支路由
2. workflow 声明格式：md（frontmatter meta：name/description + 步骤列表 body），每步 = capability 委派 + task + 判据（确定性表达式 + 可选 judge）+ 分支（pass/fail → next/retry/abort）
3. 确定性判据引擎：文件存在/grep/命令退出码（可机检）；可选 judge = agent-gateway 委派验证 capability
4. 纯编排：workflow 不直接执行业务（无 bash 等），业务 = 子 agent capability 委派
5. 测试：声明解析/装配 + 判据求值 + 分支路由 + CLI 契约 + 委派集成（mock agent-gateway）
6. `npm run verify` 全绿 + check --strict 全绿 + 术语表登记 workflow 词条

## 待确认项

- [ ] 第一个 workflow 实例（develop：orient/design/implement/test/verify 五步声明）是否随本 plan 落地，还是先只做引擎？（spec 定）
- [ ] workflow 声明文件放哪（src/workflow/workflows/？还是 project_develop_docs/instance_workflow/ 消费？）（design 定）
- [ ] 判据表达式的语法（如 `file: path` / `grep: pattern path` / `cmd: npm run check`）（design 定）

## 参考

- 研究报告 `project_develop_docs/research/2026-08-14-0009-deepseek-harness-workflow.md`（dsh workflow 模型，重构蓝本）
- 执行底座 `src/agent-gateway/`（capability 声明 + DelegationProvider + CLI）
- 现有 skill `src/../.agents/skills/develop-workflow/`（要可执行化的资产：orient/design/implement/test/verify 577 行）
- workflow 入口 `.agents/skills/develop-workflow/SKILL.md`（阶段文件按需 Read）
