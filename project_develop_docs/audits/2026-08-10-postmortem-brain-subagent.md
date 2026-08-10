# 2026-08-10-postmortem-brain-subagent（plan 23 复盘）

> 时间：2026-08-10
> 场景: plan 23（brain-subagent——大脑 subagent 集成）闭环后的过程复盘——用户驱动的形态演进（CLI → MCP 带 task_id）+ 审查报错根因 + 坑预防分流
> 关联：plan 23-brain-subagent（serve 异步端点 + subagent MCP server + 大脑 workflow）
> 审查报告：audits/2026-08-10-brain-subagent-review.md（成对）

## 1. 过程回顾

用户拍板大脑用 subagent 委派（judge 实例壳管控 + 原生 task 事件驱动），形态经讨论演进：CLI/Bash → **MCP 工具面（带 task_id）**（用户："大脑使用mcp版的带task id的"——judge 由 agent-server 管理需 id 追踪）；两形态区别登记（生命周期归属 = 区别维度，都异步）。实现委托 coder + 主 agent 端到端（start 即返 task_id → 查询 finished → judge 实例壳会话可见）+ 双路审查（3🔴+8🟡+12💭）全处置。

## 2. 设计过程的关键澄清（用户纠正）

- **两形态都是异步**（非同步/异步维度）——区别 = **subagent 生命周期谁管理**（主 agent 自管 vs serve·壳管）
- **不实现轮询/长轮询**——等信号 = **kimi run bash 机制**（bash 退出 → notification 注入 loop）——"长轮询"是 kimi 机制自带的，写进设计会误导实现（用户："你真怕你做了"）
- **MCP 工具不支持 task notification**——MCP 是请求-响应；大脑经 MCP spawn + 原生 task（后台 bash）事件驱动

## 3. 审查报错根因分析（哪些可避免）

| 报错 | 根因 | 能否避免 | 预防分流 |
|------|------|---------|---------|
| **🔴 审查/postmortem 未落盘就勾 checklist + 标"已完成"**（"勾了没落盘"第三次再犯） | 收尾顺序错：先标状态后落盘文件——checklist"勾前 ls 确认"没执行 | ✅ 能——**收尾顺序纪律**：落盘文件 → 勾 checklist → 标状态（顺序不可倒） | 📖 本 postmortem + plan checklist 语义强化（勾 = 文件真实存在） |
| **🔴 verify 声明失实**（check 4 error 说"全绿"） | 声明写在实测前（预计会绿就写了） | ✅ 能——verify 声明必须实测后写 | 📖 verify 声明 = 实测结果回填 |
| **🔴 plan 自查行含禁用词 turn** | "豁免已修"的措辞本身含禁用词，自查行也要过术语 | ✅ 能——plan 任何行都要 term-consistency | 🔒 term-consistency 已覆盖（check 拦截） |
| 🟡 subagent-mcp WS 泄漏 | 每次调用新建 client 不 close（connectEventsWs 订阅无人消费） | ✅ 能——新建 client 必须对称 close（serve 侧已有纪律，MCP 侧漏了） | 📖 新建 client 对称 close（本报告） |
| 🟡 timeout 无上限 | 只校验下限没上限（sibling 端点均有界） | ✅ 能——HTTP 端点 timeout 必有界（对齐 sibling 预算） | 📖 端点 timeout 有界（本报告） |
| 🟡 spec 接口标注与实现漂移（长轮询 vs 单次查询） | 实现时定的"单次查询"决策未回填 spec（三件套一致再犯） | ✅ 能——实现决策回填 spec/design | 📖 三件套一致 checklist + 审查捕获 |

## 4. 决策同步

- 大脑入口 = **MCP 版 runSubagent（带 task_id=session_id，serve·壳管生命周期）**；CLI 版（主 agent 自管，无 id）留验证/监督桥——两形态都异步，区别 = 生命周期归属
- 事件驱动 = 大脑原生 task（kimi run bash：bash 退出 → notification 注入大脑 loop）——**本项目不实现轮询逻辑**
- serve 异步端点 = start 即返 task_id（serve 不持后台任务，状态直查壳）+ GET 查询（有界挂起 HTTP 端点能力）
- subagent MCP server = 直连 openhands-client（sessionOps），不经 serve HTTP

## 5. 坑预防分流

| 坑 | 分流去向 |
|----|---------|
| 收尾顺序（先落盘后勾选标状态） | 📖 本 postmortem——checklist"勾前 ls"语义强制执行 |
| verify 声明实测后写 | 📖 本 postmortem |
| 新建 client 对称 close | 📖 本报告 + subagent-mcp.ts 注释（finally close） |
| 端点 timeout 有界 | 📖 本报告 + serve.ts 注释（对齐 judge 预算） |
| 实现决策回填 spec/design | 📖 三件套一致 checklist + 审查捕获 |

## 6. 总结

本次价值：**大脑 subagent 集成落地**——形态经用户多轮澄清定型（MCP 版带 task_id + 原生 task 事件驱动 + 不实现轮询），serve 异步端点 + subagent MCP server 端到端跑通（judge 实例壳管控审批可观测）。主要教训：**收尾顺序纪律**（先落盘后勾选——"勾了没落盘"第三次再犯，必须根治）+ **verify 声明实测后写** + **实现决策回填三件套**。均已分流登记。
