---
name: code-review
description: mypi 代码审查与测试规则。仅适用于 mypi 项目代码的审查和测试，不适用于其他项目或外部代码。当审查 mypi 代码、写测试、审测试、评估代码结构/抽象层次时使用。
has-sub-skill: true
type: prompt
whenToUse: 审查 mypi 代码、编写或修改测试、评估代码抽象层次或错误处理结构时。
---

审查 mypi 代码时使用的审查 lens 集合。每个子技能自包含，按任务加载对应的那个。

---

## Scope

本 skill 仅适用于 **mypi 项目代码**的审查与测试。不适用于外部项目、依赖库或其他代码。

## 子技能

- **`slop/`** — 单一抽象层次（SLAP）+ 分层错误处理审查。审查函数是否混层：业务逻辑与错误处理、高层意图与低层机制是否纠缠。**仅当用户显式要求此 lens 时使用**，不在普通审查中自动应用。
- **`test/`** — 测试编写与审查规则（本项目 `test/` 目录待建，规则通用）。契约测试（test the contract, not the implementation）+ CCCR 质量门。写测试、改测试、审查测试质量时使用。

## Routing

- 审查代码结构 / 抽象层次 / 错误处理归属 → `slop`（仅显式请求）
- 写 / 改 / 审查测试 → `test`

## 关系

- 日常审查走 `project_develop_docs/audits/README.md` 的 5 支柱框架（正确性/安全性/可维护性/性能/测试）——开发流程要求：新增/修改代码后必须自主加载本 skill 审查（见 `develop-workflow` skill"代码审查（强制）"节）
- 需要专项深度审查时，加载本 skill 的对应子技能

## Spec 对照审查（第 6 维度，独立报告）

审查代码时**对照本次开发对应的 spec**（`specs/{模块}.md`），查四件事（来源：mattpocock code-review 两轴 + 04 三审 🔴-1 实证）：

1. **spec 要求但缺失/部分实现** — spec 的核心决策登记/成功标准要求了，代码没做或只做一半（如决策登记"状态机对齐 8 状态"，代码只做 6 个）
2. **scope creep** — 代码做了 spec 没要求的，尤其越界做了 spec"什么不做（Out of Scope）"里的东西
3. **实现与决策冲突** — 代码实现方式违反 spec 登记的核心决策（决策改了没更新 spec 也算）
4. **契约消费方核验** — spec 声称"被 X 消费"的契约（如"对齐 scanner 契约"/"scanner 直接消费"），必须**打开 X 的消费代码核对形态**（如 scanner.ts 顶层 `JSON.parse as CLIHelpResponse` 无剥壳）。**04 三审 🔴-1 教训**：spec 决策 #7 明写"scanner 直接消费"，审查却没看 scanner.ts 顶层解析，单测按 `ok()` 包裹断言固化了错误实现——"对齐 X" 不能只看 spec 文字，要核对 X 怎么读

**每个发现引用 spec 原文行**（对照"核心决策登记"表）；没有对应 spec 时跳过，报告注明"无 spec 可对照"。

**独立报告**：Spec 对照结果与 5 支柱**分开列**（mattpocock 两轴分离原则——"代码符合全部规范但实现了错误的东西"会掩盖在 5 支柱里，分开才看得见）。细则见 `project_develop_docs/audits/README.md`「Spec 对照」。
