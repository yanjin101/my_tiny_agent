# my_tiny_agent Agent 工作指南

## 本文件书写原则

本文件是 my_tiny_agent 仓库的**工作指南**（给 coding agent 和人），不是 README——项目介绍看 `README.md`，模块规格看 `project_develop_docs/`。

1. **术语表先加载（话语体系一致）** — 读取本文件后**立即读** `project_develop_docs/specs/project/terminology.md`（术语表：受控词 + **中英文技术名词对照**——开发讨论/接口命名/代码注释/文档写作共用同一套话语体系，不只是写作规范）。加载后与开发者用同一套词：如迭代级 `round`（非 `turn`）、`openhands-client`（非"对接层"）、壳/小脑/大脑架构角色、OTel/OTLP 不混用。术语表是单一事实源，本文件内嵌的「写作话语体系」节只是常驻摘要——**开发/写作前先对照术语表，命中禁用词报违规（term-consistency check）**。
2. **handoff 先查（接续上下文）** — 若存在 `.mypi/handoff.md`（交接笔记：当前工作状态 + 下一步 + 环境约束），**先读它再开工**——它是主 agent 上下文压缩/换 agent 时的接续入口（工作区级，不入库）。无该文件 = 无进行中工作，直接进入常规流程。**写/更新 handoff 的规范见 `.agents/skills/handoff/SKILL.md`（触发时机 + 模板 + 维护纪律）**；阶段结束时更新它（写"当前到哪 + 下一步"），工作区干净时清空。
3. **hot-path 原则** — 只放高频热路径规则（核心原则、硬规则、项目地图、加载机制）；细节下沉到 skill / `project_develop_docs/` / 模块 README，不在本文件展开。
4. **可机检优先** — 规则先问"能不能进 check"：能则标 🔒（`npm run check` 强制）并把实现写进 `built-in-cli/check/`；不能才标 📖 靠自觉。本文件不写无法验证的空规则。
5. **单一事实源** — 规则明细放配置/代码（如 `project_develop_docs/specs/project/check.config.json`），本文件只**登记 + 指引**，不复制明细。
6. **分层更新** — 全局规则写本文件；目录级规则写最近的子目录 `AGENTS.md`（如各 skill 目录内的规范文件）。
7. **可验证** — 引用的命令、路径、文档必须真实存在（`npm run check` 的 doc-completeness / workflow-completeness 会查）。
8. **简洁** — 每节一个主题，不重复 rationale；改完代码后同步更新本文件对应描述，不留过时内容。
9. **零上下文友好（trivial）** — 假设读者是没接触过本项目的初学者 / agent：术语要么是常识、要么先解释再用，不堆行话。判断标准：新 agent 读完这句话不用查资料就能执行（vs 第 8 条"简洁"= 不啰嗦，本条 = 自包含）。
10. **树是导航，不是事实源** — 项目结构树只画目录级骨架，不展开逐文件（eve：结构由文件系统定义，文档只是地图）；细节指向模块 README。**可机检部分**：树中出现的路径必须真实存在（`tree-consistency` 检查项强制，防止树腐化）；精简度本身无法静态检查，📖 靠自觉。

## 核心原则

- **闭环验证先行** — 每个功能完成后，必须有一个自测试命令同时验证所有原始目标。不要只测最后改的那一个。
- **磨刀不误砍柴工** — 先 spec → design → plan，再写代码。讨论阶段可以反复，执行阶段不换方向。
- **目录即信息** — 功能代码（built-in-cli/、src/）和用户数据必须平级，不能嵌套。目录名必须反映内容类型。
- **根目录白名单** — 根目录只保留以下标准文件，其他文件必须放在对应子目录中：
  `package.json` / `package-lock.json` / `README.md` / `AGENTS.md` / `.gitignore` / `LICENSE` / `architecture.md`
  （规范声明 `check.config.json` 在 `project_develop_docs/specs/project/`）
  例外：`coderead/`（coderead 架构/数据流分析产物目录，2026-08-09 用户拍板登记白名单，`root-directory-whitelist` allowedDirs 已加）
  创建新文件时，先确认它属于哪个已有目录；不属于任何目录的，先创建目录再放文件，不要放根目录。
- **踩坑闭环 = 预防分流，不是记录堆积** — 坑记录（pitfalls/archive）是事后案例（append 无妨，仅追溯）；**坑的"预防"必须分流到可执行处**：能代码化 → check（🔒 程序强制，不靠 agent 记得）；不能但高频 → 模块 agent.md 自我约束（热路径规则，≤15 条防膨胀）；低频 → 案例留档。防"靠记得"约束（坑 44）。📖
- **记忆语义命名（目录即信息的延伸）** — agent/系统的**持久记忆/状态目录**用认知语义命名（`goal_memory`/`archive`/`devlog`），不用泛化"doc"；按域/主体隔离（goal/主 agent/大脑/overseer/**模块**——模块的 `devlog.md` = 模块级过程记忆，见「四种 md 文件的定位」）；有生命周期：创建（空记忆初始化）→ 活跃（闭环读写）→ 封存（提炼分流：高价值 → check/agent.md/SKILL，低价值 → 归档仅追溯）→ 遗忘（做梦机制，未来）。**文档资产（spec/design/plan 契约）不属于记忆体系**，维持各自 check 规范。📖
- **四种 md 文件的定位（模块自我认知的本体论）** — 模块的四种 md 资产各管一种"主体视角"，不混职责：`README.md` = **外部主体对模块的认知**（暴露面——内部暴露给外部的信息源，如 API/用法；认知面——外部看待内部的信息源，如依赖/架构）；`agent.md` = **内部主体的自我认知**（元认知体系 + 文档作用地图，进模块先读）；`devlog.md` = **内部主体的时间维度记忆**（过程性记忆——这个模块怎么走到现在的：决策记录/坑记录/演进里程碑/未决与 TODO，防重开已否决决策、防重复踩坑；生命周期随模块：创建→活跃→封存，坑记录必须标预防分流去向）；`SKILL`（方法论，可为单文件 `SKILL.md` 或 skills 目录，如 `.agents/skills/`）= **改变外部世界的方法论**（生产实践：怎么做，供执行方加载）。主体视角冲突时（同一内容内外表述不同）按读者拆分，不塞进一份。**来源**：computer-use 模块 2026-08-05 实践（马克思认识论三重实践模型：生产/社会政治/科学实验）——实践出处为旧 mypi 的 `mcp_service/mcp_tools/computer-use/`（参考源 = MYPI_REF），本项目仅继承方法论表述；devlog 为 2026-08-12 补充（过程记忆缺失导致死代码循环，plan 36 后治理）。📖
- **确定性工程 × Agent 混合驱动** — 系统每个环节二选一且必须明确归属：**不能出错的环节 → 确定性工程**（工程逻辑/代码/规则，必须能指出具体机制——模板/规则匹配/独立模块，可预期可调试可测试）；**动态决策的环节 → Agent**（模糊/上下文相关判断，必须说明为何需要动态决策）。**不允许模糊地带**（不能空说"用确定性方法"或"交给 Agent 智能处理"）。分层而非替代：确定性工程是底座（保下限），Agent 是上层（负责弹性）。本项目落地：确定性信号（content_changed/no_progress/errHits）、工具面白名单、状态机、trace 落盘 + 小脑语义判断、workflow 阶段决策。**来源**：open-code-review 核心设计理念（alibaba/open-code-review README）+ 术语表 `project_develop_docs/specs/project/terminology.md`（"确定性工程/混合驱动"词条）。📖
- **md 即知识源（子 agent 开发纪律）** — 模块开发默认委托 **new 子 agent**（kimi Agent 工具，zero context——子 agent 看不到主 agent 会话历史），其**领域知识来源 = 模块 `agent.md` + `README.md` + `devlog.md`**（事实契约 + 外部认知 + 过程记忆；任务书只给目标+边界，**不投喂主 agent 的实现认知**——投喂 = fork 效果：知识在主 agent 上下文和子 agent 之间单向流动，从不回流 md，下个 new agent 依旧无知）。**子 agent 产出与现有底座冲突/遗漏（造重复模块/孤立底座）= md 信息不足的直接证据** → 正确动作 = **修 md（知识固化回流）→ 重试子 agent**；主 agent 下场修补仅限决策表例外（深耦合重构，须在 plan 记录理由）。知识纪律由自定义 agent 承载（`.agents/agents/module-dev.md`——kimi 原生 agent 文件，每次委托生效，不依赖主 agent 记得）。**坑**：死代码/重复实现的根源 = 底座未文档化 + 主 agent 投喂掩盖（2026-08-12 死代码审查：approval/guardrail/`acp-hook`（现 approval-gate）/ToolStateTracker 全套底座实现+测试全绿但零接线，被后续开发遗忘造新）。📖
- **写作话语体系（术语表核心，内嵌高频易错词）** — 与开发者同一套话语体系：**写文档/代码注释用规范用词，不用禁用词**（完整表见 `project_develop_docs/specs/project/terminology.md`，`term-consistency` check 强制）。高频易错核心：
  - 迭代级一轮循环 → `round`（**禁用 `turn`**；存量 `turn_start`/`turn_end` 描述时加注"实指迭代级"）
  - 被管 agent → `小脑`（kimi agent runtime / kimi acp）；壳 → `agent-server`（OpenHands）；大脑 → 主 agent + 用户；`openhands-client` = agent 消费层（**禁用 `managed-agent`/`对接层`/`调度层`**）
  - 状态术语：写壳状态机用 OpenHands 8 态（IDLE/RUNNING/…）；写 ACP 协议事件**不要**引入 v2 的 `state_update` 状态名（当前壳跑 ACP v1，无统一状态枚举）
  - 工具生命周期语义：`judge`（验证裁决，临时，状态在 agent runtime session）vs `followup`（委派启动，可复用，openhands-mcp 托管，原 `steer` 改名 2026-08-13）vs `steer`（step 级注入纠偏原语，参考 deepseek-harness，当前未实现）——**禁用 `subagent-mcp`**（统一 `followup mcp`，2026-08-10 拍板 + 2026-08-13 改名）
  - 方法论：`确定性工程 × Agent 混合驱动`（写"某环节由确定性工程保证"必须指出具体机制；写"交给 Agent"必须说明为何需要动态决策）
  - 语义纠偏：`记忆召回`≠`RAG`、`wire 重放`≠`记忆召回`、OTel 与 OTLP 不混用
  - 引号豁免：确需引用禁用词本身（如描述存量 `turn_start`、kimi 的 `turn` 概念）用引号包裹，否则报违规

## 硬规则

规范分两层：**🔒 check 程序强制**（`npm run check` 拦截，见 `built-in-cli/check/`）与 **📖 AI 自觉**（文档约束，靠 agent 遵守）。

| 硬规则 | 层 | 程序化执行 |
|--------|----|-----------|
| 根目录白名单（目录即信息） | 🔒 | `root-directory-whitelist` |
| 每个模块必须有 types.ts（开发时先写 types.ts 再写实现） | 🔒 | `module-structure` |
| 模块名必须在 spec 有用户讨论的定义（src/{module} 对应 specs/modules/{module}.md + spec 含用户拍板引用，不能无中生有） | 🔒 | `module-structure` |
| 模块依赖红线（见下） | 🔒 | `module-boundaries` |
| 工具命名规范（CLI Harness 标准） | 🔒 | `tool-naming` |
| 文档头部 创建日期+场景 | 🔒 | `doc-completeness` |
| spec→design→plan 配套与时序 | 🔒 | `workflow-completeness`（时序错误：已登记的存量 → warning，新违规 → error） |
| hook 目录结构（hook.md + 程序） | 🔒 | `hooks-structure` |
| 结构树路径必须真实存在（树是导航） | 🔒 | `tree-consistency` |
| 配置式规则引擎（目录 README/命名/TODO 残留） | 🔒 | `rules` |
| 已完成 plan 引用的路径必须真实存在 | 🔒 | `plan-status-consistency` |
| plan ticket 闭环（已完成必须验收全勾 + 完成 checklist 全勾；进行中全勾提醒；**>1 张进行中拦截**） | 🔒 | `plan-ticket-closure` |
| 注册 CLI 的 help --json 必须满足 CLIHelpResponse 契约（scanner 直接消费） | 🔒 | `cli-contract` |
| 平铺 spec/design/plan 时序（spec ≤ design ≤ plan） | 🔒 | `doc-order` |
| markdown 链接锚点有对应标题 | 🔒 | `link-anchor` |
| 术语用词一致性（受控词表翻译，术语表见 `project_develop_docs/specs/project/terminology.md`，随项目规范声明） | 🔒 | `term-consistency` |
| 文档引用真实存在（路径/命令/诊断码新鲜度） | 🔒 | `doc-reference-freshness` |
| 代码枚举值必须被文档说明覆盖 | 🔒 | `enum-doc-coverage` |
| 有流程描述必有 mermaid 图（warning+hint） | 🔒 | `doc-flow-diagram` |
| 已删除符号必须保持删除（防复活残留） | 🔒 | `removed-symbols` |
| 项目必须由 git 管理（变更可追踪/可回退） | 🔒 | `git-versioned` |
| 错误码 ERR_XXX | 📖 | —（无法静态检查） |
| 避免硬编码路径（文档 + 代码：盘符/git bash 盘符/UNC/用户主目录） | 🔒 | `no-user-path`（error 级；存量违规登记 baseline 降级 warning） |
| 测试用例 + 闭环验证 | 📖 | —（`npm test` 执行，不检查覆盖） |
| 代码审查（新增/修改代码后自主 code review，加载 code-review skill） | 📖 | —（无法静态检查，靠 agent 自觉，流程见 develop-workflow skill） |
| 工具选型三方案 / 10k+★ | 📖 | —（决策纪律） |
| 对话纪律（grill-me/读文档） | 📖 | —（交互纪律） |
| 坑记录必须有"预防"且标注分流去向（🔒 check / 📖 agent.md / 案例） | 🔒 | `pitfall-prevention-split` |
| 开发流程开工前先认领 plan（状态行"待实施"→"进行中"；一次一个，干完改"已完成"） | 📖 | —（软约束，无法静态检查；ticket 机制见 `plans/README.md` §Plan 推进） |
| 开发前先读模块 agent.md（进模块先读：`src/{模块}/agent.md` 是 AI 开发指南——世界观/接口/纪律/文档地图）。**新模块/独立子模块开发默认委托 subagent（md 即知识源：任务书只给目标+边界，不投喂主 agent 实现认知；子 agent 先读目标模块 agent.md + README 获取领域知识）**，主 agent 亲自开发仅限决策表例外（深耦合重构）且须在 plan 记录理由；**子 agent 产出与现有底座冲突/遗漏 = md 信息不足 → 修 md 再重试（知识固化回流），主 agent 不下场修补** | 📖 | —（动作不可静态检查；agent.md 合规由 `agent-md-rules` + `requireAgentMd` check 强制；委托决策表 + 顺序见 develop-workflow「子模块开发委托」节；知识纪律承载 `.agents/agents/module-dev.md`） |

> 加新规则时先问"能不能进 check"：能则标 🔒（实现写进 `built-in-cli/check/`），不能才标 📖。

### 关于工具选型

- 优先 GitHub 10k+★ 的成熟工具。不造轮子。 📖
- 优先"打包"的工具——一个 CLI 完成写 + 预览 + 验证，不拼三个。 📖
- 评估三个方案后再决定：太重的是什么、太轻的是什么、刚刚好的那个是什么。 📖

### 关于代码

- 避免硬编码路径。用环境变量 + 平台自适应回退。 📖
- 错误处理必须有明确的错误码（ERR_XXX）。 📖
- **模块依赖红线** 🔒 `module-boundaries`（谁不得 import 谁，违反 `npm run check` 直接 error）。具体规则以 `project_develop_docs/specs/project/check.config.json` 的 `moduleBoundaries.rules` 为单一事实源，明细见 check README，新增红线只改配置一处。

### 关于验证

- 代码写完必须有测试用例。 📖
- 有对外产出的功能（如课件页面），必须有自测试命令（如 `npm run verify`）。 📖
- 自测试命令必须检查所有原始目标，不是只检查最后做的那一个。 📖
- 验证不通过 → 停止提交，修好再继续。 📖
- **验证/验收 = 确定性工程 × Agent 混合驱动**（术语表"确定性工程" + research/2026-08-04-0218，非二选一）：**确定性工程负责"不能出错"的环节**（用户观测面渲染验收用 CDP DOM 断言精确读文本、判成功用退出码/DOM/事件字段、流程约束用程序强制），**Agent 负责"动态决策"环节**（OCR 文本含义理解、报错语义判断、临场排查方向）。**用户观测面渲染验收必须用 CDP DOM 断言（确定性工程），不用 OCR 猜**——OCR 概率性长文本读不全会误判"截断"；OCR 只在 Agent 需要"理解内容"时才用（补充诊断，非验收判据）。 📖

### 关于对话

- 用户说"讨论方案"时，先用 `/grill-me` 拷问方案，再写 plan。
- 复杂决策先读 `project_develop_docs/` 下的相关设计文档，再找代码。

## 热点文件（高频读写，先读/先引用）

| 文件 | 用途 |
|------|------|
| `project_develop_docs/specs/project/terminology.md` | **术语表**（受控词表，term-consistency 单一事实源）——写作/审查以规范用词为准，命中禁用词报违规 |
| `project_develop_docs/specs/project/check.config.json` | **项目规范声明**（check 规则单一事实源：白名单/moduleBoundaries/baseline 等） |
| `AGENTS.md` | 本文件（项目工作指南 + 结构树） |
| `.mypi/goal_memory/env.md` | **大脑环境指示**（用户最新指示：三分屏义务 + 环境准备要求——SessionStart hook 每次会话启动重读 → 注入 AGENTS.md「大脑环境指示（hook 维护）」节，plan 35） |

## 项目结构

```
my_tiny_agent/
├── .agents/skills/         ← 项目级 skill（按需加载的规范知识，从 mypi 迁移 2026-08-08）
│   ├── develop-workflow/   开发流程规范（**知识源 + workflow 强制**——2026-08-14 收尾：skill 降级为"怎么写"的知识细则，阶段推进走 workflow CLI `workflow run --file develop --step <阶段> --instance <实例文件>`；入口 SKILL.md 路由 + 阶段文件 orient/design/implement/test/verify + 主题 doc-writing/review-check；CLI 标准、Hook 开发规范）
│   ├── mypi-hooks/         Hook 定义文件（每个子目录一个独立 Hook，observe-only：trace/compliance-self-check/overseer）
│   ├── agent-profiles/     Agent Profile 路由
│   ├── check/              规范检查用法（docs/structure/workflow 子 skill；引擎在 built-in-cli/check/）
│   ├── code-review/        代码审查（父容器：slop/ + test/）
│   ├── research/           研究报告写作规范
│   ├── retrospective/      阶段性复盘（阶段完成后的过程/报错/决策/坑复盘 → postmortem + 预防分流）
│   └── skill-solidify/     skill 固化（skill → code）
├── .agents/agents/         ← 项目级自定义 agent 文件（kimi 原生发现目录，2026-08-12）
│   └── module-dev.md       模块开发 agent（md 即知识源：先读模块 agent.md + README，发现底座未文档化 → 报告缺口不造新；承载委托纪律，见 AGENTS.md「md 即知识源」）
├── .agents/hooks/          ← kimi 原生 hooks（用户级 config.toml 注册，observe-only；workDir 项目检测防污染其他项目）
│   ├── test-guard/         测试命令管道拦截（PreToolUse：`npm test | tail` 阻断，防实时输出被吞）
│   └── session-start-env/  环境指示注入（SessionStart：读 `.mypi/goal_memory/env.md` → 幂等更新 AGENTS.md「大脑环境指示（hook 维护）」节——startup/resume 都触发，plan 35 约束 3 三分屏）
├── project_develop_docs/   ← 项目文档（从 mypi 迁移 2026-08-08；历史文档路径指向旧实现，标注参考）
│   ├── README.md            总控入口（子目录职责 + 写入时机）
│   ├── 复利工程方法论.md   开发哲学
│   ├── 模块开发规范.md     开发流程
│   ├── 维护流程/           文档维护（质量检查 + 整理）
│   ├── specs/             Spec 文件（project/ = 项目级规范声明：check.config.json + terminology.md；模板见同目录 template.md）
│   ├── designs/           设计文档（模板见同目录 template.md）
│   ├── plans/             Plan 文件（模板见同目录 template.md；Plan 推进 = ticket 机制，见 plans/README.md）
│   ├── research/          技术调研（外部项目研究）
│   ├── audits/            代码审查与质量审计
│   ├── dev-workflows/     开发工作流定义
│   ├── instance_workflow/   workflow 实例（任务级执行依据：develop/ 开发任务 + integration-test/ 测试判据，模板见 .agents/skills/ 对应 skill）
│   └── devlogs/           开发踩坑记录
├── built-in-cli/           ← 内置 CLI 工具集（CLI Harness 标准）
│   ├── check/              ← 可移植项目规范检查 CLI（@mypi/check 引擎，零外部依赖，从 mypi 迁移）
│   │   ├── package.json       独立包（@mypi/check）
│   │   ├── bin/check.js       CLI 入口（--json/--strict/--root/--config）
│   │   ├── default-config.json  引擎内置可移植默认（全 disabled，无 --config 时兜底）
│   │   └── src/               types / config / runner / checkers / formats
│   ├── service/              ← App 级进程管理 CLI（start 拉起长驻服务 + pid 文件 + 就绪探测 / stop taskkill 整树 + 孤儿兜底 / status 活性，2026-08-09 移植；管 screen-tools 8123 / openhands-mcp 8130 / **brain-dashboard 观测页托管 8124（2026-08-11）** / **e2e-mcp 主 agent 观测工具面 8126（2026-08-12，plan 33——service 托管 + 项目级 .kimi-code/mcp.json 挂载，spec「主 agent 只挂 e2e MCP」落地）** / **brain-link 大脑工具面 8125（2026-08-12，plan 34——约束 1 落地：e2e-mcp env 注入 OH_BRAIN_MCP_CONFIG 大脑挂 brain-link cu_* 工具面 + brain-link env 注入 OH_CEREBELLUM_MCP_CONFIG 小脑挂 screen-tools screen_* 白名单禁 bash）** / agent-server 8000（**approval-gate 门控注入，plan 35——wrapper 先 exec patch（消费层 src/openhands-client/approval-gate.ts 定义）再 runpy 起 openhands.agent_server，Bash 无条件 reject（plan 38 沙箱门控废弃，2026-08-13——大脑文件写改 cu_save_* 工具面 plan 40）**，APPROVAL_GATE_ENABLED=false 可关）+ **idle-watchdog 空闲回收（2026-08-11，plan 29：轮询 /server_info 超阈值自动回收 agent-server；2026-08-13 plan 39 级联回收——回收壳时级联回收依赖壳的工具面服务 e2e-mcp/brain-link/openhands-mcp，brain-dashboard 保留）**；brain-dashboard-server 含 **POST /api/events/{id} 原始事件落盘**（plan 30：观测页转发 agent-server WS 原始事件 → .mypi/traces/events/））
│   ├── window-facts/       ← Win32 窗口事实源 CLI（ctypes 只读：list/active/self-test，screen 工具服务确定性通道，2026-08-09 移植）
│   ├── browser-test/       ← 前端验收 CLI（@mypi/browser-test：Node 壳 + venv python（browser-use 0.11.9 + playwright 1.62.0）→ headless Chrome DOM 断言——open/read/assert/self-test，确定性渲染验收（CDP DOM 断言纪律落地，2026-08-15 plan 54））
│   └── trace/              ← trace 消费 CLI（mytiny-trace：ls/show/review/html 回放 .mypi/traces/ span 树——目录分层 conversations/agent_core/events，review 复盘聚合（plan 31），CLI Harness 标准，2026-08-10 移植）
├── src/                    ← agent 核心代码（2026-08-08 从 mypi-agent-core 移植 + scope 原语解耦改造；**模块级 md 三件套：`agent.md`（自我认知）+ `README.md`（外部认知）+ `devlog.md`（过程记忆，2026-08-12 起）**）
│   ├── index.ts            装配/入口（memory 恢复 → createTools(注入) → Agent → TUI → hooks）
│   ├── agent.ts            Agent React Loop
│   ├── llm.ts              LLM 客户端（流式 SSE + 非流式）
│   ├── parser.ts           输出解析
│   ├── config.ts           配置系统
│   ├── session.ts          SessionManager（wire.jsonl 会话持久化）
│   ├── types.ts            共享类型
│   ├── tools/              ToolRegistry + 12 内置工具（state/memory 工具工厂注入句柄）
│   ├── hooks/              observe-only 事件订阅（仅装配层 import）
│   ├── memory/             AgentStore（{cwd}/.mypi/agents）+ EngramStore（engram.md）
│   ├── openhands-client/   OpenHands 消费层核心骨架（2026-08-08 移植；8 命令 + 状态机 + 读写模型 + 可插拔 Transport；**brain-dashboard/ 观测页资产（2026-08-11 重定位，service manager 8124 托管**——serve 移除后观测页归本模块）；**approval-gate 门控已接线（2026-08-12，plan 35 约束 3 Bash 门控 + plan 38 沙箱门控——service-manager agent-server def 注入，Bash 沙箱门控（plan 38：workspace 内文件读写 approve，其他 reject）；前提 kimi config default_permission_mode=manual 产 ask（yolo 直接 approve 无效）；曾用名 `acp-hook`）**）
│   ├── openhands-mcp/      OpenHands 控制面（首个消费方，CLI Harness 标准；注册表分发 + --flag/--json 双输入，2026-08-08 移植；**service 级 2026-08-10**：--http --port 长驻 HTTP JSON API（POST /api/command，service manager 托管 8130）+ **内部托管 followup mcp**（followup_start/followup_status 注册进工具面，独立 8127 停用）+ goal_control 工具（主 agent 工具面）= goal 命令封装）
│   ├── openhands-tools/    cu_*/e2e_* 工具面 MCP server（第三消费方；cu_* 控制小脑 + e2e_* 观测闭环；steer 已移入 openhands-mcp 内部托管——2026-08-10 plan 27（2026-08-13 改名 followup 委派启动，steer 语义回归 step 级注入原语）），不注册——computer-use 未注册拍板，2026-08-09 移植；**e2e-mcp 例外：2026-08-12 plan 33 经项目级 .kimi-code/mcp.json 挂载给主 agent（service 托管 8126，观测工具面）**——cu_*/screen_* 仍不注册；**computer-use-user-interact.ts 封装层（2026-08-12 plan 37：computer_use 类 goal 用户交互 goal 封装——注入模板 + 搭屏 workflow + 归一化解析，e2e_spawn 注入分流）**；**brain-link 服务托管 8125（2026-08-12 plan 34：约束 1 落地——大脑会话挂 brain-link cu_* 工具面 + 小脑会话挂 screen-tools screen_* 白名单，双会话 MCP 接线闭合）**；**brain-save-mcp.ts 独立 stdio MCP（2026-08-13 plan 40：cu_save_* 3 命令——大脑写自己 workspace 复盘三写点（workflow/pitfall/audit），命令内写死路径零逃逸，不进 brain-link（职责域分离），OH_BRAIN_MCP_CONFIG 追加 stdio 条目随会话 spawn）**；**2026-08-14 plan 53 小脑输入输出化 + hook 事件驱动：cu_act 单动作下发（执行→hook 打断→大脑决策→再执行循环）+ hook（brain-link 检测小脑完成信号 → brain-session.json（e2e-mcp spawn 写）拿大脑会话 id → sessionPrompt 注入决策请求唤醒大脑）+ cu_trace 全量回溯（壳事件分页）+ 事件加工（thought 归并/tool_call 摘要），替代大脑轮询**；**2026-08-15 plan 53 Step 16 外部注入独立化：brain-inject.ts 共享注入底层（injectBrainMessage——busy 保护查壳实时（pit90）+ sendMessage run 参数化，brain-link 注入决策请求 / e2e_steer 共用）+ e2e_steer 工具（主 agent → 大脑外部注入，run=false 纯入队不打断，独立于 brain_link hook 消息队列防洗脑——术语表「大小脑链接」组：brain_link = inner 大脑↔小脑控制链接，主 agent 外部注入 = steer/外界消息接收器）+ 旧 steer_start 归档（steer.ts 移 archive/2026-08-15-steer-archived/，openhands-mcp registry 移除）**；**2026-08-15 plan 65 e2e CLI（mytiny-e2e）**：主 agent e2e 操作双通道之一（CLI + MCP，复用 handleCall 零逻辑分叉，`e2e-cli.ts` + `bin/e2e-cli.js`，观察用 cron pit82）**；**2026-08-15 plan 66 大脑工具面极简重构（兼容 dsh 极简模式）**：工具面 7→3（cu_act/cu_observe/cu_status——旧 cu_get_events/cu_trace 并入 cu_status trace、cu_input_method 并入 cu_observe、cu_schema 移除）+ cu_memory 单工具 4 command（recall/save_*，brain-save 合并）；输入 `{command, ...扁平参数}`（SWE-bench 风格）+ 输出纯文本（body + 行尾 `[error: ...]`）；cu_status.status 任务状态（phase/ready/last_action/stalled，无 step——phase 确定性惰性验证三分屏）；描述自包含（坑预防分流：A 类坐标/参数语义进描述、B 类应用域进注入模板——逆向工程，spec `project_develop_docs/specs/modules/brain-tool-minimal.md`）**）
│   ├── capability/         capability 模块（依赖 cordis 的独立模块，2026-08-14 立项 plan 44：原 agent-gateway 迁入 runtime/ 子模块——capability-loader + KimiProvider 作 agent runtime 依赖；对外 ctx.capabilities 服务（list/load/delegate，cordis Service）；插件骨架模板 templates/（apply/Service/consumer）给 coder 复制填业务；委派 = kimi CLI `--agent-file <decl> -p "<task>"`；错误码统一 CAPABILITY 前缀（见 `src/capability/types.ts`）；结果落盘 .mypi/capability/）
│   ├── workflow/           workflow 编排层（开发流程可执行化，2026-08-14 立项 plan 43：workflow 声明 = md（frontmatter meta + body 声明式步骤列表），执行器确定性推进——委派 capability 服务（ctx.capabilities.delegate 进程内消费）+ 判据（确定性 file/grep/cmd + 可选 judge 裁决 JSON 二次解析）+ 分支路由（pass→next/fail→retry/abort）；**纯编排不做业务执行**（业务 = 子 agent capability 委派）；CLI Harness 标准：run/list/help --json；执行结果落盘 .mypi/workflow/；第一个实例 develop 五步声明（orient/design/implement/test/verify）；**plan 45 任务实例注入（--instance + step inputs + delegate 前能力断言）**）
│   ├── develop-service/    develop-service 开发流程 cordis 服务插件（2026-08-14 立项 plan 46：apply(ctx) 注册 ctx.develop 服务——run 执行开发流程 / stage 单步推进 / listWorkflows；**复用 workflow-executor 编排 + capability 委派（薄服务壳零重写，plan 44 死代码教训）**；依赖链单向 develop-service → workflow → capability；CLI 装配消费链（workflow CLI 进程内 ctx.plugin(DevelopService + CapabilitiesService)，命令面不变）；错误码统一 DEVELOP 前缀（CLI 归一化为 WORKFLOW 前缀））
│   ├── judge-service/      judge-service 验证裁决 cordis 服务插件（2026-08-14 立项 plan 47：apply(ctx) 注册 ctx.judge 服务——judge 方法委派验证 capability 做 LLM 裁决 + 二次解析裁决 JSON（复用 judge-engine parseJudgeVerdict）；**judge-engine 的 judge 分支改调本服务（单一实现消内联，语义零变化）**；依赖链单向 judge-service → workflow → capability；错误码统一 JUDGE 前缀）
│   ├── ocr/               OCR 感知引擎（双通道：TS PaddleOCR + Python winrt 子进程；独立零依赖，不注册，2026-08-09 移植）
│   ├── screen-tools/      screen 工具服务消费层（第四个消费方；ScreenMcpBridge + dispatch + MCP stdio/http server，13 个 screen_* 工具，不注册——computer-use 未注册拍板，2026-08-09 移植）
│   ├── screen-mcp/        screen-mcp 引擎（自研 MCP server：GDI 截图 + Win32 FFI + 14 screen_* 工具 + 截图缓存；vision 层复用 ocr/（同源不重复移植），bin/screen-mcp.js 被 screen-tools spawn，不注册，2026-08-09 移植）
│   ├── tui/                AppTUI（纯展示层，零业务依赖）
│   ├── agent-profiles/     角色加载（src/profiles/roles/*.yaml）
│   ├── compaction/         上下文压缩（Full-Replace）
│   ├── cli-harness/        CLI 扩展标准类型（scanner 已归档 2026-08-12）
│   ├── bin/                tsx ?raw loader（register-raw-text-loader.mjs）
│   ├── profiles/           角色定义 YAML（内移，根目录白名单不允许平级）
│   ├── test/               核心测试 + run-all 聚合器
│   ├── tsconfig.json       构建配置（内移）
│   └── env.d.ts            ?raw 模块类型声明（内移）
├── AGENTS.md               ← 本文件（项目工作指南）
├── README.md               ← 项目简介（外部主体认知：是什么/特性/快速开始）
├── architecture.md         ← 架构文档（三级主体/工具接口/状态机/审批门控/AI-native 机制）
├── assets/                 ← 仓库静态资源（README 演示图等）
├── package.json            ← npm run check / verify（跑 built-in-cli/check 引擎 + 项目规范声明）
└── .gitignore
```

> **死代码归档（2026-08-12，plan 36）**：`src/openhands-client/approval.ts` + `guardrail.ts` + 对应测试、`src/helpers/project.ts`、`src/tools/harness/bridge.ts`、`src/cli-harness/scanner.ts`、`src/memory/MemoryStore.ts`、`src/subagent-runtime/` 已移 `project_develop_docs/archive/2026-08-12-dead-code/`（保留 `src/` 目录结构供追溯）——零生产消费方死代码，物理隔离防再造（复用时从 archive 取回，勿从零重写）。

> **cli-harness 标准**：CLI 扩展标准（ToolCLI 接口 + scanner）规范见 `.agents/skills/develop-workflow/cli-harness-spec.md`；旧 mypi 有实现参考（参考源，见下节）。

## 参考源约定（旧 mypi）

> **本项目 = 从旧 mypi 迁移的 tiny agent**：先迁移知识资产（AGENTS.md / skills / project_develop_docs / check 引擎），2026-08-08 起按用户拍板**复制实现 + scope 原语解耦改造**移植 agent 核心接口（src/）。旧 本项目保留原样作**参考源**（历史决策、实现细节、耦合教训对照）。
> - **引用方式**：以环境变量 `MYPI_REF` 标注参考源路径（路径值由用户环境提供）；**文档/代码不硬编码参考源路径**（no-user-path 硬规则）。需要对照旧实现时，按 `MYPI_REF` 环境变量定位。**文件级映射**（本项目模块 ↔ 参考源具体文件）见 `project_develop_docs/参考源映射表.md`——开发前查表定位，不靠记忆/grep。
> - **文档标注**：`project_develop_docs/` 中迁移的历史文档（plans/designs/archive/devlogs/research）内路径指向旧实现——标注「历史参考（参考源 = MYPI_REF）」不逐条改。
> - **复用边界**：方法论/规范/坑记录可复用；代码移植 = **复制实现 + scope 原语解耦改造**（2026-08-08 用户拍板，取代早期"从零重写"约定）。外设移植节奏（2026-08-08 用户拍板）：agent 核心（src/）→ OpenHands 消费层核心骨架（src/openhands-client/）→ 控制面 CLI（src/openhands-mcp/，04 已移植）→ ~~大脑介入通道 serve（src/openhands-serve/，05 已移植；**2026-08-10 用户拍板移除**——无用户拍板 + 职责回归 agent-server/消费层，文档归档 archive/serve-removed-2026-08-10/）~~ → cu_*/e2e_* 工具面（src/openhands-tools/，06 已移植，不注册——computer-use 未注册拍板）→ OCR 感知引擎（src/ocr/，07 已移植，独立零依赖不注册）→ screen 工具服务（src/screen-tools/ 消费层 + src/screen-mcp/ 引擎，08 已移植，vision 层复用 src/ocr/ 不重复移植，不注册——computer-use 未注册拍板）→ App 级进程管理（built-in-cli/service/，09 已移植，start/stop/status + taskkill 进程树，管 screen-tools 常驻 + agent-server 外部引用）已移植；screen 工具服务其余（mcp_service 其余工具）按需后续阶段移植，computer-use 工具保持未注册。**服务托管（2026-08-10 用户拍板）**：openhands-mcp 是 service、agent-server 也是 service，都由 service manager 管理；followup mcp 由 openhands-mcp 托管（术语表登记）。

## 机制设计哲学（CLI / skill / hook / MCP / cron 实用性区分）

> 五种机制怎么选，**按官方实用性口径**（对齐 kimi code 官方文档 `docs/en/customization/`：skills/hooks/mcp/plugins/agents）：每个机制 = "本质 + 触发 + 典型场景 + LLM/程序各干什么"。cron 官方无独立文档（内置工具面），按研究报告 `research/2026-08-06-2207-kimi-cron-vs-mcp.md` 补。

### 表一：机制一览（本质/触发/作用/典型场景）

| 机制 | 本质 | 触发方式 | 对 LLM 作用 | **典型场景（用在哪）** |
|------|------|---------|------------|----------------------|
| **skill** | 轻量知识文档（YAML：type/whenToUse），扩展模型能力 | 按需加载（slash 命令 / 模型 whenToUse 自动调用 / disableModelInvocation 可禁） | 给 LLM 知识/规范（弱——LLM 决定用不用） | **告诉 LLM 怎么做**：代码风格规范、PR 审查流程、commit 格式、开发流程（LLM 需要领域知识/规范时） |
| **CLI** | 可执行程序（CLI Harness 标准），确定性检查/产出 | 命令驱动（agent/CI 自觉调用，help --json 契约） | 返回退出码/JSON（强约束——结果可程序化消费） | **确定性检查/产出**：规范检查、自测试、可移植工具（要"随时可查 + 失败可阻断"时） |
| **MCP** | 开放协议：模型安全调用外部进程/服务暴露的工具 | 请求-响应（agent 在 `run()` 内 callTool，session 内动态） | 工具面约束（强——模型只能调注册工具；但 agent 空闲时不可达） | **agent 会话内动态调能力**：读 GitHub issue、查数据库、操作文件系统（LLM 在 `run()` 内按需用） |
| **hook** | 自动触发脚本：预先声明"每当 X 发生，跑这个脚本" | 事件触发（event + matcher + command） | 可阻断（**退出码 0=放行 2=阻断**，fail-open）；注入事件 JSON 给脚本 | **某事件发生时自动反应**：安全拦截（rm -rf 前阻断）、后台任务完成通知、自动检查（事件驱动，不依赖 LLM 自觉） |
| **check** | 规范检查 CLI（执行引擎可移植；规范声明 = 项目主体所有，在 `project_develop_docs/specs/project/`） | 命令驱动（agent 整理自身时自觉跑 npm run check） | 规范违规判定（强——error 必须修） | **agent 改完自己验证规范**：结构/文档/工作流检查（LLM 改完代码后自觉跑） |
| **cron** | 宿主定时调度（kimi 内置工具面 CronCreate/Delete） | **系统级 fire**（到点注入 `<cron-fire>` 信封 → steer → 强制 LLM 响应） | **最强——空闲也强制唤醒**（唯一有唤醒权） | **agent 空闲时也要被定时叫醒**：监督/心跳/定期检查（唯一有唤醒权；被管会话无此能力需主 agent 代持） |

**场景选择速记**（按"你要什么"反查）：
- **要让 LLM 懂规矩** → skill（知识）
- **要确定性地查/产出** → CLI（执行）
- **要 LLM 会话内动态用能力** → MCP（工具）
- **要事件发生时自动反应** → hook（脚本）
- **要改完自己验证规范** → check（自检）
- **要空闲也被定时叫醒** → cron（闹钟）

### 表二：LLM / 程序各干什么（分工占比）

> 从实际开发看，每个机制就是"程序"和"LLM"怎么分工——谁干得多，机制就往谁那边偏。

| 机制 | **LLM 干什么** | **程序干什么** | 谁干得多 |
|------|--------------|--------------|---------|
| **skill** | 读知识、理解、按 whenToUse 决定要不要用 | 只是存文档、加载时注入（几乎不干活） | **LLM 干绝大部分**（程序是装知识的盒子） |
| **CLI** | 选命令、传参数、读结果 | 真正执行命令逻辑、算检查结果、返回退出码 | **程序干绝大部分**（LLM 只点按钮） |
| **MCP** | 选工具、填参数、消费返回 | 工具逻辑实现（读 DB/操作文件）、schema 校验 | **程序干绝大部分**（LLM 只调接口） |
| **hook** | **完全不参与**（LLM 甚至不知道被触发） | 事件订阅、跑脚本、判定退出码 | **纯程序**（100% 程序） |
| **check** | 改完代码后自觉跑一下 | 规则引擎检查、报违规清单 | **纯程序**（100% 程序） |
| **cron** | **不参与执行**（只在 fire 后被唤醒） | 定时器、到点注入信封、强制开一轮 LLM | **纯程序**（100% 程序） |

**分工谱系**（从 LLM 多到程序多）：
```
skill：LLM 读知识干活（程序只是盒子）
CLI/MCP：程序执行干活，LLM 点按钮/填参数
hook/check/cron：程序全包（LLM 不参与或仅被唤醒）
```

**关键结论**：
1. **cron 是唯一有"系统级 fire 唤醒权"的原语**——agent 空闲时只有 cron 能叫醒它（fire → steer → 强制 LLM 响应）。MCP 无此能力（agent 空闲无 `run()`，工具不会被调用）；hook 无此能力（事件触发不注入 LLM）。
2. **MCP 是唯一"agent 生命周期内动态"的工具面**——agent 在 `run()` 内按需调用，频率/参数由 agent 动态决定。hook 静态注册做不到动态。
3. **cron 的生命周期归 agent**（subagent/被管会话无 CronManager）——**"谁要有定时唤醒能力，谁就必须是主 agent 或有宿主支持"**。被管会话（壳内大脑/小脑）想要系统级 fire，kimi 不给，需壳层支持或主 agent 代持。
4. **skill 与 CLI 都是 LLM 主导，区分在"知识 vs 执行"**：skill = 知识文档（给 LLM 看，无跨主体沟通）；CLI = 执行程序（**调用主体 ≠ 实现主体**，借外部系统实现——如 bash CLI 由 git bash shell 实现，故需 `help --json`/JSON-out 契约协调）。"程序强制"是 CI 用法（check 被 CI 调、看退出码），不是 CLI 本体。
5. **"动态控制 + 系统级 fire"的组合 = 只有 cron**——用户闹钟类比（设闹钟/改时间/开关 = CronCreate/CronDelete 动态；到点强制叫醒 = 系统级 fire）。MCP/hook 都给不了这个组合，这是平台能力边界，不是实现问题。
6. **hook 可阻断性（官方）**：退出码 2=block（如拦截危险 shell 命令）；但 fail-open（脚本失败不中断工作）——适合警报/轻量拦截，**不适合作为唯一安全屏障**（高风险操作靠 permission 审批）。

**为什么需要 CLI（相对 skill/hook 的优势）**：
- **vs skill**：skill 靠 AI 自觉执行，CLI 同样靠自觉调用（无主体性，agent 不调就沉默）——**区别在"知识 vs 执行"**：CLI 借外部系统实现（bash/shell 等），调用方与实现方需用 `help --json`/JSON-out 通用契约协调（skill 无此问题——知识就是给 agent 看的，无跨主体沟通）；CLI 有确定性 JSON 契约（`help --json`/JSON-out）可被程序化消费（CI 场景），skill 没有输出契约
- **vs hook**：hook 是**事件驱动**——只在声明的 event 发生时触发，事件不发生就永远沉默。CLI 是**命令驱动**——提供"被主动调用的入口"（调用方 agent/CI 自觉发起），调用方每次调用拿到"成功/失败"信号（退出码：0 成功、非 0 失败），看到失败就能停下。检查/产出类需求要"随时可查 + 失败可阻断"，hook 给不了——**不是给不了"强制力"（CLI 也没有，靠调用方自觉），而是给不了"可被主动查询的入口"（触发模型决定它只能被动等事件）**（退出码机制原理见 `built-in-cli/check/README.md`"设计原理"节）
- **三者可组合**：CLI 产出检查结果 → hook 记录运行行为 → skill 提供执行规范

**硬规则**：凡是"检查/产出"类需求一律做成 CLI（进 `built-in-cli/`），不要塞进 skill 文档或 hook 事件里。

## 模块生命周期 Scope 分类（原语，明细见 `designs/module-lifecycle.md`）

> 第一性原理：**Scope = 拥有状态的 identity + lifetime**。设计任何持状态模块/组件时先判定归属，防"状态泄漏"反模式。📖（无法静态检查，靠设计时自觉）

| Scope | 状态身份（keyed by） | 生命周期 |
|-------|---------------------|---------|
| `App` | 无（全局单例） | 进程 |
| `Workspace` | workspaceId | 工作区 |
| `Session` | sessionId | 一次会话 |
| `Agent` | agentId | 一个 agent |

**自检句**：*"当此 scope 被销毁时，这份状态应该随之消失吗？"* — 是 → scope 正确；必须存活于 scope 之外 → 太短上移一层；本应每单元一份却被共享 → 太长下移一层。

**核心反模式**：App 级 Service 里 `Map<sessionId,…>` 存 per-session 状态 = 泄漏（无人清理 + 丢类型安全）。

**Multi-Scope 拆分**：一个域同时在多个 lifetime 拥有状态 → 按 lifetime 边界拆成"全局 registry（App）/ factory" + "per-instance"（例：`createOpenHandsClient` = App 级 factory，OpenHandsClient = Session 实例）。

**依赖方向**：基础层不得依赖上层（reuse 反转 = 环）。

**MCP 工具三态分类（2026-08-08 审查定）**：MCP 协议面无状态（tools/list + tools/call 请求-响应，无隐式会话身份），但工具按语义分三类——
① **纯命令/查询工具**（act/click/type/hotkey/scroll/window_title/windows_list/screen_size）= 无状态；
② **感知工具**（screen_perceive 的 `content_changed`/`no_progress`）= 跨调用指纹状态（引擎 progressState，**"相对上次"语义必需**，属实现细节，非 Scope owned state）；
③ **会话控制工具**（cu_*/e2e_*）= 业务级有状态（被管会话 + 事件游标），**状态身份必须显式 keyed by target/conversation**——禁止 App 级隐式持有（如模块级 `let brainClient` 复用最近会话 = 反模式边缘，见 e2e-mcp:130）。
进程内实现细节（截图缓存/OCR 模型/指纹）不构成 Scope owned state；App 常驻 = 进程部署形态（service 管理），与协议面无状态不矛盾。

## 按需加载的规范知识（skill 路由）

以下规范在对应场景自动加载，不常驻本文件：
- 开发流程（入口 SKILL.md 路由 + 阶段文件 orient/design/implement/test/verify + 主题 doc-writing/review-check——**入口注入 + 按需 Read**，上下文只载当前阶段；含文档写作与整理纪律、CLI Harness 标准、Hook 开发规范、工具选型、闭环验证、全局 10 条红线；**阶段推进走 workflow CLI：`workflow run --file develop --step <阶段> --instance <实例文件>`——skill 是知识细则，推进由 workflow 强制门禁**）→ `develop-workflow` skill
- Agent Profile 路由 → `agent-profiles` skill
- 研究报告写作（primary sources/引用/画图软约束）→ `research` skill
- 代码审查 lens（slop/test）→ `code-review` skill
- 阶段性复盘（阶段完成后的过程/报错/决策/坑复盘 → postmortem + 预防分流）→ `retrospective` skill
- 项目规范检查（check CLI 用法/检查项/输出解析）→ `check` skill（自包含：用法不依赖本文件，见 `.agents/skills/check/`）
- 端到端 goal 闭环观测纪律（主 agent 观测者：给 goal 后不介入执行，只观察+用户叫停才介入）→ `e2e-supervision` skill（**integration-test-workflow 模板的实例**）
- 面向测试的通用开发方法论（预期行为→可验证判据→测试 workflow→自测试验证，防跑偏；**入口 + 阶段文件 contract/execute/review**，熔断红线 ≥10 次或 ≥5min 退出审计；e2e-supervision 是其一个实例）→ `integration-test-workflow` skill（模板）
- 修 bug 通用方法论（复现→定位根因→最小修复→回归→防复发；紧接测试 workflow 之后）→ `bug-fix-workflow` skill（模板）

## Hooks 必载约束

mypi-hooks 是 **observe-only 程序化事件订阅**：内部 hook（含 `handler.mjs`）由宿主 agent 引擎（kimi-code 或 mypi compat 层）订阅 `AgentEvent` 自动执行，AI 不需要手动执行检查。读取本文件时，了解 `.agents/skills/mypi-hooks/` 下各 hook 的声明（`hook.md`）即可；约束 AI 自身行为的规范（推理自检）见 `develop-workflow` skill 的 "AI 输出行为约束" 节。hook 开发规范见 `develop-workflow` skill 的 "Hook 系统规范" 节，系统规格见 `project_develop_docs/specs/modules/hooks.md`（旧 mypi 的代码实现 bridge 作参考源，参考源 = MYPI_REF）。

## 大脑环境指示（hook 维护）

# 大脑环境指示（用户最新指示——SessionStart hook 每次会话启动重读）

> 本文件是用户给大脑的最新指示（用户随时可改）。SessionStart hook 每次会话启动
> 读取本文件 → 渲染到项目根 AGENTS.md「大脑环境指示（hook 维护）」节 → kimi 检测
> AGENTS.md 变化自动重载注入 system prompt（startup/resume 都触发）。
> 注意：节内子标题用 ### 层级（### 不会与节标题 ## 冲突，hook 按 ## 断节）。

### 三分屏义务（必须就位）

三屏可见是用户能看到执行过程的前提（人类观察需要）：
- 屏 1：kimi 终端（主 agent 用户控制面）
- 屏 2：brain-dashboard 观测页（:8124）
- 屏 3：VS Code 操作面（小脑实际操作面——屏 3 不动，防干扰 OCR 感知）

三分屏搭建归大脑 goal 流程：小脑 screen_* 点图标（如左下角 VS Code 图标）启动操作面，
**无 bash 捷径**（bash 被 agent-server 层物理门控 reject——约束 3 Bash 门控）。

### 环境准备要求

- 大脑闭环第一义务 = 确认 env.md 已注入（system prompt 含「大脑环境指示」节）+ 三分屏就位
- 主 agent 是观测者，不碰屏幕（观测者纪律）

### 感知通道选型（决策用哪个工具时的通用纪律）

- win API（确定性，优先）：screen_windows_list / screen_window_title / screen_layout_windows / screen_screen_size
  —— 窗口身份/布局/几何（谁在哪、多大、重叠没、窗口标题是什么）——GetWindowRect 像素级精确，零 OCR 误差
- YOLO（screen_icons）：图标/图形元素定位（找图标在哪、确认图形存在）——图形非文本，OCR 读不到
- OCR（screen_perceive / screen_perceive_region）：文本内容（文档正文/报错关键词/按钮文字/tooltip）——唯一读文本通道
- 决策规则：几何/身份 → win API；图形定位 → YOLO；读文本 → OCR；确认动作生效 → win API 优先（window_title 变化），OCR 兜底
- 组合模式（不盲点，启动未运行应用）：YOLO 定位图标 → 鼠标 hover → OCR 读 tooltip 确认身份（是目标应用才点）→ 点击
  —— 禁止盲点：点击前必须确认目标身份（tooltip/标题/位置），点空气/点错窗口 = 浪费多步 + 可能误操作
- 布局/几何判定禁止用 YOLO/OCR 猜（概率性不可靠，坑 104）；layout 三列用 mid_hwnd + norm_left/norm_mid（精确占比，坑 105）

### 用户优先级占位

- （用户后续指示在此追加——hook 每次会话启动重读，改动即生效）
