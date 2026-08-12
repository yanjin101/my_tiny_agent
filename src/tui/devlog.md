# devlog: tui（模块过程记忆——决策/坑/演进/未决）

> 本文件是 tui 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

（暂无/待补充）

## 决策记录

- **纯展示层零业务依赖**（红线 `tui → *`，module-boundaries）：只 import pi-tui（@earendil-works/pi-tui）+ 本目录文件，不得 import 业务模块。
- **渲染状态全内存态**：answerBuf/transcriptText/selectorActive 等渲染状态不持久化、不落盘（App 级进程生命周期）。
- **业务判定上移消费方**：审批/no_progress/信号判定不落 AppTUI——只渲染装配层转来的事件（observe 语义）。
- **行数保护**：onAnswer 超 100 行、onEnd 历史超 200 行截断（防 overlay 跳动）——保持此保护，勿删。
- **resetThinkingOnNextTurn 语义**：新用户输入首轮清旧 thinking，同次输入多轮 tool call 不 reset。

## 坑记录

- **坑：TUI 输入框跳动**（2026-07-30 修复两轮，旧 mypi）：postmortem-tui-jitter → 改内联渲染（postmortem-tui-inline-input）解决——行数截断保护（100/200 行）即此坑的预防机制，勿回退。

## 演进里程碑

- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植（AppTUI + ThinkingView + BorderedEditor，依赖 @earendil-works/pi-tui ^0.81.1；moduleBoundaries 加 `tui → *` 红线）
- **2026-07-30（旧 mypi）**：输入框跳动修复（改内联渲染，postmortem-tui-inline-input）
