# 2026-08-10-brain-subagent-review 审查报告

> 时间：2026-08-10
> 场景: plan 23（brain-subagent——大脑 subagent 集成：serve 异步端点 + subagent MCP server）闭环前双路对抗式审查
> 审查范围：serve.ts 异步端点 / subagent-mcp.ts（新）/ service-manager 注册 / 测试 / README / spec + design + plan
> 审查方式：openhandsserve-reviewer（代码 0🔴+4🟡+7💭）+ openhandsserve-doc-reviewer（流程 3🔴+4🟡+5💭）
> 状态：全部处置完成，plan 23 闭环

## 总体评价

异步形态实现正确（start 即返 task_id=session_id、serve 不持后台任务、状态直查壳、不实现轮询逻辑——等信号 kimi run bash 机制），测试全绿，端到端验证（judge 实例壳会话可见）。流程审查抓到 3 个 🔴 全在主 agent 收尾环节（audits 未落盘就勾选标状态 = "勾了没落盘"再犯；verify 声明失实；plan 裸 turn），已处置。

## 🔴 阻塞项（3 项，已修）

| # | 问题 | 位置 | 处置 |
|---|------|------|------|
| 1 | **审查/postmortem 未落盘但 checklist 已勾、状态标"已完成"——虚假勾选**（"勾了没落盘"再犯） | plan:5/:33/:34 | ✅ 本报告 + postmortem 落盘（checklist 勾前 ls 确认真实存在） |
| 2 | **verify 全绿声明失实**（check 4 error：2 audits 缺失 + 2 turn） | plan:5/:28/:35 | ✅ audits 落盘 + plan turn 措辞修 + strict check 复验全绿 |
| 3 | **plan 裸用禁用词 turn**（声称"已修豁免"那行） | plan:32 | ✅ 改"禁用词排查已处理"（不含 turn）+ strict check 复验 |

## 🟡 建议项（8 项，全部已处置）

| # | 问题 | 处置 |
|---|------|------|
| 1（代码） | subagent-mcp spawn 路径 WS 连接泄漏（每次 subagent_start 新建 client 不 close，事件流 socket 泄漏） | ✅ subagent_start 返回前 client.close()（finally，只关连接不改状态，judge 实例壳侧继续跑）；测试补 close 断言（fake client 加 close） |
| 2（代码） | serve GET timeout 无上限（超大值挂住 HTTP + 轮询一天） | ✅ Math.min(timeout, 300_000)（对齐 judge 预算） |
| 3（文档） | spec 接口定义 subagent_status 仍写"长轮询完成信号"，实现单次查询（决策未回填） | ✅ spec/design 同步"单次查询不挂起；等信号 serve GET 有界挂起（bash curl）" |
| 4（文档） | plan 验收计数 13 vs 12（serve 原 19 vs 20） | ✅ 改"异步端点 12（serve 总 32 = 原 20 + 12）" |
| 5（文档） | 委托执行方式记录弱（缺 agent.md 任务书 + 抽查验收） | ✅ plan 补实现方式节（委托 + 抽查 + 端到端 + 小修复自改依据） |
| 6（文档） | git 治理：全量未提交，回滚方式落空 | ✅ 按 plan 边界分批提交（serve 端点 + MCP server + 文档三件套） |
| 7（代码） | timeout 空串静默当 0（💭 升级） | ✅ 空串 → 400（ERR_OPENHANDS_SERVE_SUBAGENT_TIMEOUT） |
| 8（文档） | design 推演残留（§3/§4 自我问答 + §8 待办未标已解决）+ serve agent.md 未补异步端点 | ✅ design §3/§4/§8 清理已定；serve agent.md 接口规范补 /api/subagent/* |

## 💭 观察（12 项，登记）

1. ERR_OPENHANDS_SERVE_SUBAGENT_TASK 复用两种语义（task 必填 / task_id 编码非法）——登记
2. GET /api/subagent/start 前缀匹配（GET 到 start 不 404 查不存在会话返 running）——无实害，登记
3. querySubagent 与 runSubagent 骨架 idle 探测语义差异（骨架探测 finalResponse 非空视为完成，端点只认 FINISHED）——design 按 execution_status 投影，登记
4. MCP 侧 task 缺失普通 Error vs serve 400——各自协议内合理，登记
5. 每调用新建 client 读盘开销（StateStore/FactLog 构造）——文档化接受
6. withTimeout 仅 http 模式（stdio 无超时包装，壳慢时可能孤儿会话无清理）——登记
7. spec 决策表"完成信号载体"行无用户原话——语义已登记，原话未逐条贴
8. spec 成功标准 [ ] 未勾（plan 22 同款历史惯例）——本次已勾，统一口径待办
9. AGENTS.md 移植节奏段未列 subagent-mcp（新增非移植）——登记
10. plan 状态标"已完成"先于审查落盘（🔴-1 根源——收尾顺序纪律）——postmortem 登记
11. serve GET timeout 有界上限 300s 与 judge 预算对齐（本次修复）
12. subagent-mcp 后端形态（直连 sessionOps）设计决策已回填 design §4

## 合规确认（审查肯定项）

- ✅ 门面单向 + 无 ESM 环 + 零新依赖；异步形态 + Scope 原语（serve 不持后台任务，无 App 级 task 表）
- ✅ 状态映射三态一致（serve querySubagent / MCP subagent_status 同语义）；错误码透传（SPAWN/SEND/TRANSPORT）
- ✅ 坑 44/53 落地（无调用方轮询/长轮询代码；serve 有界挂起是 HTTP 端点能力；MCP 单次查询；等信号 kimi run bash 机制）
- ✅ 审批可观测（judge 实例壳会话——端到端记录确认）
- ✅ doc-order（spec 05:40 ≤ design 06:00 ≤ plan 06:05）；决策登记含用户原话（3 条）
- ✅ 全量 npm test（serve 32 + subagent-mcp 12 + judge 25 + service 11）+ typecheck + `npm run check -- --strict` 全绿
- ✅ no-user-path / no-process-timestamp / baseline 只减不增；一次一个 plan

## 统计

| 级别 | 原数量 | 已处置 |
|------|--------|--------|
| 🔴 阻塞项 | 3 | 3/3 |
| 🟡 建议项 | 8 | 8/8 |
| 💭 观察 | 12 | 登记留档 |

> 关键教训：**收尾顺序纪律**——审查/postmortem 落盘**后**才能勾 checklist + 标"已完成"（🔴-1 再犯"勾了没落盘"）；**verify 声明必须实测后写**（🔴-2）；**plan 自查行也要过术语检查**（🔴-3）。
