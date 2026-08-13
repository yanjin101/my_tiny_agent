# Topic — doc-writing（文档写作全集：命名 / 禁用词 / 移动重构）

> 条件加载（写文档/移动文档时读）。Spec/Design/Plan/README 的写作纪律在 `design.md`（Stage 2），本文件管横切写作规则。

## 文档命名与放置

| 文档类型 | 命名 | 放置 | 易犯错误 |
|---------|------|------|---------|
| research | `YYYY-MM-DD-HHMM-{slug}.md` | `project_develop_docs/research/` | 只写日期前缀漏 `HHMM` 分钟（`rules` 的 file-naming 已强制） |
| spec/design | `{模块}.md` 或多份时 `{模块}/` 聚簇 | `specs/` / `designs/` 按**模块归属** | 按主题散放/放错模块目录 |
| plan | `{phase}-{模块}.md` | `plans/` | 不带 phase 前缀 |
| 归档 | 保留原文件名 | `{目录}/archive/`（plan 按 `archive/{模块}/`） | 删掉旧版本而非归档 |

## 文档引用禁用词（term-consistency 豁免用法）

- 引用含禁用词（如 `turn`）的**外部/源码路径**（kimi 的 `turn-step.ts`）：用完整路径（`packages/agent-core/src/loop/turn-step.ts`——`/` 前缀触发 pathRef 豁免）；**不用反引号包裹裸文件名**——反引号豁免仅对引号**直接包裹词本身**（`` `turn` ``）生效，`turn-step` 后接 `-` 不豁免（check 实测）
- 确需引用禁用词概念本身（如描述存量 API）：引号包裹 + 加注（AGENTS.md「写作话语体系」约定），不得裸写

## 文档移动 / 重构纪律（移动 ≠ 搬运）

1. **移动后必须重审内容**：内容是否与当前代码/最新版本同步（如 design 从 v1 移到新位置，内容仍是 v1 = 误导读者）
2. **更新所有引用**：grep 旧路径全局替换；同步更新 `specs/designs/plans README` 索引、`AGENTS.md` 项目结构树、`module-index.md`、`check.config.json` 的 docRef/baseline
3. **归档动作**：被取代的版本进 `archive/`，不删除；归档文件保留原头部，标注被什么取代
4. **搬移重构三核对（2026-08-13 审查教训，plan 41）**：① 按**规则条目**逐条对照旧版（grep 关键句，不只章节标题——🔴2 教训：标题层对上、条目层漏了对话纪律 3 条）；② 写完实时 `wc -l` 量行数（预算先于内容，入口 ≤70 行是防遗忘核心机制）；③ 跨文件取内容进新文件 = 登记来源（spec 决策表或注释——🔴4 教训：从模块级坑取规则进阶段红线也算"新增"，要登记）

## Red lines (this topic)

1. research 命名带 `HHMM` 分钟；plan 带 phase 前缀；spec/design 按模块归属
2. 引用禁用词的外部路径用完整路径触发豁免，不用反引号包裹裸文件名
3. 移动文档后必须重审内容 + grep 旧路径全局替换（README 索引/AGENTS.md 树/check.config baseline）
4. 被取代版本进 archive/ 不删除，保留原头部标注被什么取代
5. 搬移重构三核对：按规则条目 grep 对照旧版（不只标题）；写完 wc -l 量行数（预算先于内容）；跨文件取内容登记来源
