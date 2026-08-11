# Postmortem：plan 30 trace 重构

> 创建日期: 2026-08-11 21:40
> 场景: plan 30（trace 模块重构：目录分层 + span 命名对齐 + 原始事件落盘）阶段完成复盘——过程合规、审查报错根因、决策同步、坑预防分流（与 review 成对，audits/2026-08-11-trace-restructure-review.md）

## 过程概述

trace 模块语义梳理（对齐 openhands-sdk/kimi/Vercel AI SDK + 术语表）→ 用户拍板重构方案（两种 trace 机制并存、目录分层、命名对齐、存量归档）→ 术语表先登记（event/conversation/agent core）→ spec/design/plan 30 → 委托 coder A（记录端）+ B（消费端）→ 主 agent 验收 + handler 前缀修复 + 归档 + 文档同步 → 对抗式审查（agent-105/106，🔴 无）→ 🟡/💭 全处置 → verify 全绿。

## 审查报错根因分析

| 审查发现 | 根因 | 可避免？ |
|---------|------|---------|
| html 默认输出写回根目录（🟡-1，双审查都发现） | 主 agent 改 html.ts/design 时只改了渲染逻辑，**没核对 CLI 默认输出路径**——归档动作和 CLI 写回动作不自洽 | ✅ 可避免：改动后 grep 同类路径（`traces-` 输出）——doc 一致性检查节"适配/改名/删除后 grep 参考源特征词"覆盖场景，本次遗漏 |
| 术语表 agent core 词条残留 run/tool（🟡-2） | 术语表登记在命名对齐**之前**，登记时写的旧语义，后续改名没回查术语表 | ✅ 可避免：改名后全量 grep 旧词（`run/tool span` 在术语表）——"改动后全量同步检查"节场景，本次遗漏 |
| instance_workflow 阶段表过时（🟡-3） | Step 0 实例化后没随阶段推进更新 | ✅ 可避免：阶段切换时更新实例文件（workflow 已要求"阶段切换/完成时更新"） |
| handler.mjs traceId 无 agent_ 前缀（coder A 遗留） | 任务书最小范围未提前缀，coder 按字面做；主 agent 验收时靠 coder B 的 reader slice 冲突才发现 | ✅ 可避免：任务书写清 traceId 前缀契约（spec 已写 agent_{agentId}.jsonl，任务书应引用） |

**共性根因**：主 agent 改了 A 没同步 B——"改动后全量同步检查"执行不彻底（改 html 没查输出路径、改命名没查术语表、建实例文件没更新阶段表）。审查 agent 独立视角补上了主 agent 认知盲区。

## 决策同步记录

- 术语表登记 3 词条：`event`（原始事件，对齐 openhands-sdk EventLog）/ `conversation`（壳会话，对齐 openhands-sdk BaseConversation，≠ session）/ `agent core`（本项目引擎，≠ agent runtime = kimi 小脑，禁用 agent_runtime 目录名）
- trace 两种机制并存（span 树 + 原始事件，用户拍板"就不能做两种 trace 吗"）
- 目录分层 conversations/agent_core/events（目录名 = 术语表词条）
- span 命名：run = 交互级（壳会话一次 run()，openhands-sdk 语义）、round = 迭代级（一轮循环，术语表语义）——subagent → run、run → round
- 存量归档（不迁移，重跑 e2e 生成新数据）
- 原始事件落盘 = 浏览器转发（app.js WS 事件 POST 同源 8124）——服务端零外部依赖无 WS 客户端，浏览器已有事件流

## 坑预防分流

| 坑（现象/根因） | 避免措施 | 分流去向 |
|---------------|---------|---------|
| 改了 A 没同步 B（html 输出路径 / 术语表旧词 / 实例阶段表） | 改动后 grep 旧词/同类符号全量检查（已有 check 指引）；审查补盲区 | 📖 workflow（develop-workflow「改动后全量同步检查」——软约束，本次教训说明需更强执行） |
| 任务书最小范围导致接口契约漏（traceId 前缀） | 委托任务书写清 spec 接口契约（traceId 前缀 = spec 事实），不只写"最小改动" | 📖 workflow（委托任务书模板应含接口契约引用） |
| 术语表登记与实现时序错位（先登记后改名） | 术语表登记与命名对齐**同一批次**完成，不跨阶段 | 📖 自觉（术语表是单一事实源，改名词条要同批回查） |

## 结论

plan 30 完成：trace 模块重构落地（目录分层 + 命名对齐 + 原始事件落盘），verify --strict 全绿，对抗式审查通过，🟡/💭 全处置。核心教训 = "改了 A 忘同步 B"再次出现（html 路径/术语表/实例表 3 处），审查独立视角有效补盲，后续开发需强化改动后全量同步检查的执行。
