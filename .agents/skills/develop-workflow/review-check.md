# Topic — review-check（审查：代码审查 + 对抗式审查 + 职责路由）

> 条件加载（Implement 完成后、Verify 之前读）。审查查"代码对不对 + 流程合不合规 + 决策与实现是否一致"。

## 代码审查（强制）

**每次新增/修改代码后，先自主加载 `code-review` skill 审查本次变更，再进入验证。** 不审查 = 交付不完整。

- **触发时机**：Implement 完成后、Verify 之前；快速修复同样适用（修完即审）
- **审查范围**：本次改动的文件（不审查无关代码）
- **审查框架**：5 支柱（正确性/安全性/可维护性/性能/测试），分级 🔴 阻塞 / 🟡 建议 / 💭 小改进
- **结果处置**：🔴 必须修复后才算完成；🟡/💭 可保留，落盘到 `project_develop_docs/audits/` 追踪
- **历史实例追溯**：模块 README「审查」节记录"上次审查实例 + 时点 + 发现要点"（就近原则：src/{模块}/README.md）——仅供追溯（谁审的/发现了什么），**新建不用实例 id**（知识在 reviewer 文件，已固化"已知坑"节）
- **完整框架**见 `project_develop_docs/audits/README.md`；审查 lens（slop/test）见 `code-review` skill

## 对抗式审查（独立视角，大任务必做）

**实施完成后（验收前），开后台对抗审查子 agent 复核本次开发过程。** 主 agent 有认知盲区（改了 A 忘同步 B、中途拍板没登记 plan、design 承诺没落地），独立视角才能发现。

- **触发时机**：Implement + 文档三件套完成后、验收（verify）之前；大任务（多文件/跨文档/长会话）必做
- **开法（每次 new，不 resume）**：后台 `Agent(run_in_background=true, subagent_type=explore)`，prompt 先让它读模块级 reviewer 文件（`.agents/agents/{模块}-reviewer.md` / `{模块}-doc-reviewer.md`）拿模块知识，再明确"对抗式审查、只读、以文件系统+git 为证据"。**审查一律新实例**——resume 实例带"上次审过"预设，对抗强度衰减
- **维度**（大任务可拆两个子 agent 分工）：
  - **流程与文档**：plan ticket 状态/认领/归档、baseline 只减不增、文档规范、模块 README 同步、git 提交边界、devlogs/audits 完整性
  - **代码与 spec 对照**：spec 决策表逐条 vs 实现、事件透传彻底性、scope 原语自洽、死代码/残留、测试覆盖、决策改了没更新 spec
- **结果处置**：🔴 必须修（验收前）；🟡/💭 落盘 audits/ 追踪；审查结论写入审查报告；**审查建议落地必重跑 check/test 自证**——以工具实测结果为准，不盲信审查文字

## Agent 职责路由（模块级审查专家）

**审查专家按模块划分**（目录即信息：`.agents/agents/{模块}-reviewer.md` + `{模块}-doc-reviewer.md`）——审查知识**固化在 agent 文件正文**，主 agent 每次只需一句"审查 X 模块的改动"，不重复传审查知识（节省主上下文）。

- **代码审查** → `{模块}-reviewer`（对照该模块 spec 决策表逐条验证）
- **文档/流程审查** → `{模块}-doc-reviewer`（审 plan ticket/baseline/文档规范/git 治理）
- **新模块开发** → 建新模块级 reviewer 文件（复制现有模板，改模块上下文：spec 决策表 + 已知坑）
- **实例开法（每次 new，不 resume）** → 审查一律新实例：prompt 先读 reviewer 文件注入知识；不 resume 审查实例（resume 官方语义 = "continue the same task"，重审诉求是"换个视角重新对"）
- **实例开法步骤（零上下文可执行）**：
  1. 选 reviewer：代码/spec → `{模块}-reviewer`；文档/流程 → `{模块}-doc-reviewer`
  2. 开新实例：prompt 含 a) 先读对应 reviewer 文件拿模块知识；b) 审查维度；c) "对抗式审查、只读、以文件系统+git 为证据"；d) 输出分级清单（🔴/🟡/💭 + 结论）
  3. 处置：🔴 修（验收前）；🟡/💭 落盘 audits/；审查结论写审查报告
- **workflow 只承载规则**（何时选/建哪个 agent），**不承载映射**（哪模块用哪个 agent id——模块在演进，映射动态决定）

## Red lines (this topic)

1. 每次新增/修改代码后先审查再验证；不审查 = 交付不完整（🔴 必须修复后才算完成）
2. 对抗式审查一律 new 实例，不 resume（resume = 对抗强度衰减）
3. 审查建议落地必重跑 check/test 自证，不盲信审查文字
4. 审查知识固化在 reviewer 文件，workflow 只承载规则不承载映射
5. 审查结论写审查报告落盘 audits/；🟡/💭 追踪不丢弃
