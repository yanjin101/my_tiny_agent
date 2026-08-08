---
name: research
description: mypi 研究报告规范 — 调查外部项目/技术/API/机制，产出一份可给人读的技术调研报告。当用户要求研究外部主题、写研究报告、或委托后台子 agent 调研时使用。
type: prompt
whenToUse: 用户要求研究外部项目/框架/API/机制、写研究报告、后台子 agent 做调研时。
---

用户要求调研一个外部主题并产出研究报告。

---

# mypi 研究报告规范

## 研究纪律

- **只信 primary sources**：官方文档、源码、规范、first-party API——不二手转述；每个结论追回到拥有它的源头
- **每条 claim 引用来源**：报告中每个关键结论附来源（官方链接/源码路径:行号/API 文档），读者能核实——"你有贴官方链接吗"是高频返工点
- **后台 agent 协作**（仿 mattpocock research）：大调研用后台子 agent 跑，主 agent 继续干活；子 agent 产出单份 md 报告，主 agent 审查后落盘
- **结论明确**：报告末尾必须有"结论 / 与 mypi 的相关性"一节，不许开放式结尾
- **不硬编码用户路径**：报告中的来源/引用不写个人机器绝对路径（`C:\Users\...`、`D:\...`）——用户级目录写 `~`，项目内写相对路径，换机器不失效（细则见 research/README.md「写作规范」）

## 画图软约束（涉及流程语义必画）

**研究报告涉及架构/调用链/时序/多组件交互时，必须画 mermaid 图**（flowchart/sequenceDiagram）——这是重复提醒最多的欠账，不是可选项。**简单研究（纯概念/翻译/流程极简 ≤2 步无分支）不强制**——画图反而过度设计。

- 判据表（什么该画/什么可豁免）见 `project_develop_docs/research/README.md`「check 工具自查」
- 画完校验 mermaid 语法（VS Code 预览，或 coderead skill 的 check-mermaid 脚本），有错误按行号修正再交
- 注意区分：本 skill 是"研究主题时按规范画图"；coderead skill 是"分析代码库时画图"——别等用户提醒"用 coderead 画流程图"

## 产出规范（细则见 research/README.md，单一事实源）

| 项 | 要求 | 强制层 |
|----|------|--------|
| 文件名 | `YYYY-MM-DD-HHMM-{slug}.md` | 🔒 check（rules.file-naming） |
| 头部 | `> 创建日期:` + `> 场景:` | 🔒 check（doc-completeness） |
| 大白话 | know-what / know-how，黑话降级，案例优先 | 📖 自觉 |
| mermaid 图 | 涉及流程语义必画；简单研究豁免 | 📖 软约束（本文档上节） |
| 结论明确 | 末尾"结论 / 与 mypi 的相关性" | 📖 自觉 |

## 细则

- `project_develop_docs/research/README.md` — 文件名/写作规范/大白话/画图判据/调研方法（单一事实源）
