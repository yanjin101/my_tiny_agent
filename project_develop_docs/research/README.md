---
title: Research 目录规范
description: research/ 目录 — 技术调研与分析文档
type: guide
---

# Research — 技术调研与分析

## 职责

存放技术调研文档，包括：

- 框架/库的选型对比
- 架构方案的可行性分析
- 第三方 API / 学术论文调研
- 外部项目源码分析

## 文件名规范

`YYYY-MM-DD-HHMM-<slug>.md`

- **日期+时间** — 精确到分钟，确保按时间排序即写作顺序
- **slug** — 英文小写连字符，反映调研主题

示例：
```
2026-07-28-1549-tma1-agent-observability.md
2026-07-28-1651-moss-self-evolution.md
```

## 写作规范

每篇必须包含：

- **来源** — GitHub 链接 / arXiv 链接 / 其他
- **调研日期**
- **核心发现** — 一句话总结
- **与 mypi 的相关性** — 能借鉴什么、不能照搬什么
- **不硬编码用户路径** — 报告里的来源/引用用可移植表述：用户级目录写 `~`（如 `~/.kimi-code/plugins/managed/computer-use/`），项目内写相对路径（如 `project_develop_docs/research/`）。**不写个人机器绝对路径**（`C:\Users\<用户名>\...`、`D:\learn\...`）——换机器/换用户即失效，读者无法核实；必须指明具体位置时，用"结构 + 相对位置"描述（如"kimi 插件 managed 目录下的 computer-use 子目录"）

### 读者 = 人（大白话，不是技术黑话）

报告是**给人看的**（含未来的自己），不是给 AI 的压缩包。写的时候：

- **know what**：这个现象/机制**是什么**——先用人话讲清（"命令没跑成功，界面画了个红叉告诉你"），再给术语
- **know how**：**怎么查、怎么复现**——步骤可操作（去哪查、搜什么、看什么字段、怎么判断），读者能照着做
- **黑话降级**：术语（isError / exitCode / toolCallId / 判别联合等）要么不用，要么**先用大白话解释再用**（"结果上盖了个'失败'的章 = isError: true"）；技术细节服务于理解，不是主角
- **案例优先**：能用真实案例（带数据、可复现）讲清的，不要泛化成抽象机制——读者记住的是"**这个 ✗ 是哪来的**"，不是"✗ 的一般原理"
- **一条主线**：现象 → 怎么查 → 证据字段 → 根因 → 一句话结论（侦探式溯源，每步可验证），不写流程流水账

**判断标准**：一个没接触过的读者读完，能复述"这是什么 + 怎么查"——复述不出来，就是写成了黑话。

### check 工具自查（doc-flow-diagram）

check 里有 **`doc-flow-diagram`** 子工具（检查"有流程描述但无 mermaid 图"，warning 级），写报告时**可自觉用它自查**——不是强制（research/ 不在其默认扫描范围），但工具语义可作写报告的判据：

- **工具做什么**：检查文档标题含流程语义词（流程/管线/生命周期/数据流/事件流/接线/交互/架构）时，是否带 mermaid 图——有流程必有图，给人/agent 读的架构说明
- **手动运行**：`npm run check -- --checks doc-flow-diagram`（对 research/ 无输出属正常——工具默认只扫 `src/*/README.md` 与 `built-in-cli/*/README.md`，research/ 需自觉对齐工具语义）
- **判据参考**（与工具同口径）：

| 场景 | 应补图 | 可不补 |
|------|--------|--------|
| 协议栈 / 分层架构（如 OpenHands 两层协议） | ✅ | |
| 事件流 / 数据流 / 调用链 | ✅ | |
| 多组件交互（前端↔server↔agent） | ✅ | |
| 流程极简（≤2 步且无分支） | | ✅ |

## 研究纪律（primary sources + 引用）

- **只信 primary sources**：官方文档、源码、规范、first-party API——不二手转述；每个结论追回到拥有它的源头
- **每条 claim 引用来源**：关键结论附来源（官方链接/源码文件:行号/API 文档），读者能核实——"你有贴官方链接吗"是高频返工点
- **后台 agent 协作**（仿 mattpocock research）：大调研用后台子 agent 跑，主 agent 继续干活；子 agent 产出单份 md 报告，主 agent 审查后落盘
- **结论明确**：报告末尾必须有"结论 / 与 mypi 的相关性"一节，不许开放式结尾
- **画图**：涉及架构/调用链/时序/多组件交互必须画 mermaid 图（见上表判据），这是重复提醒最多的欠账——写报告前先想"这篇要不要图"，别等用户提醒

## 调研方法

### GitHub 搜索技巧

```
搜索项目：   GitHub 搜索栏或 github.com/search
排序方式：   s=stars&o=desc
质量判断：   综合 stars + 最近更新日期 + Issue 活跃度
关键词策略： 先宽后窄，多轮迭代
```

常用搜索模式：

| 目标 | 搜索词 |
|------|--------|
| 自监督/自纠错 agent | `self-correction agent AI coding` |
| 子 agent 审查 | `subagent review audit code` |
| agent 元认知 | `meta-cognition agent self-reflection` |
| agent 记忆系统 | `persistent memory coding agent MCP` |
| agent 行为学习 | `agent behavior learning user preferences` |

### arXiv 搜索技巧

```
搜索地址：   https://arxiv.org/search/
分类：       cs.AI / cs.SE / cs.MA / cs.CL
排序：       Submitted (newest first)
关键词：     agent self-evolution / agent meta-cognition / self-improving agent
```

### 评估标准

调研结果按以下维度评估后决定是否深入研究：

| 标准 | 说明 |
|------|------|
| ★ 项目活跃度 | 近 3 个月有提交，Issue 有回复 |
| ★ 社区规模 | stars > 100 或论文被引 > 5 |
| ★ 相关性 | 与"agent 自纠"核心痛点直接相关 |
| ★ 技术可行性 | 能在 mypi 现有技术栈中借鉴 |
| ★ 文档质量 | README / 论文结构清晰，能快速理解架构 |
