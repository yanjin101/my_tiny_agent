# Review: 12/15 对抗式审查报告（trace 移植 + session 复用）

> 时间：2026-08-10
> 场景: 12-trace（现 14-trace）与 9aa8926（session 复用）提交后**未做对抗式审查即提交**（流程违规，用户追问触发补做）——后台双 agent 对抗式审查（代码/spec + 文档/流程）的发现与处置落盘。本文件与 postmortem 成对，同时记录审查机制加固（checklist 加审查项）。

## 审查阵容

- **agent-42**（代码/spec 对照，new 实例，读 openhandsclient-reviewer.md）：spec 决策表 vs 实现 / 状态机合法性 / scope 原语 / trace-recorder 生命周期 / 错误码
- **agent-43**（文档/流程，new 实例，读 openhandsclient-doc-reviewer.md）：plan ticket / 三件套规范 / baseline / git 治理 / postmortem

**触发背景**：提交前跳过 review 环节（develop-workflow SKILL L98「对抗式审查大任务必做」未执行）——用户追问"你的对抗式审查有吗" + "不是有 checklist 吗 怎么没生效"，暴露两层机制缺陷（详见 §机制加固）。

## agent-42 发现与处置（代码/spec）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | 模块 spec 决策表与实现反向矛盾：`specs/modules/openhands-client.md` 决策表「小脑语义 = 一次性执行器（call 级）」，代码 HEAD 已是会话复用；design 仅 §会话管理策略更新，标题/场景/决策表/Scope 归属表/反模式对照五处残留旧语义 | ✅ 已同步（见 §处置明细） |
| 2 | 🔴 | trace-recorder 不写 conclusion：`specs/trace.md:96` 要求 HTML 任务结论卡片从 subagent 根 span 的 conclusion attrs 渲染，recorder 从不设置（engine.output 被 L99 注释丢弃） | ✅ 已修：recorder 消费 engine.output → conclusion；无显式结论兜底文案；errHits 计数（结论卡片醒目） |
| 3 | 🟡 | 过期注释说谎：commands.ts:83/441 + brain-link.ts:252 仍写"一次性执行器/每次新建" | ✅ 已修（与实现对齐） |
| 4 | 🟡 | serve close() 不释放 WS → 复现 04 三审 keep-alive 挂死 | ✅ 已修：serve.ts close 补 client.close() |
| 5 | 🟡 | state_update 镜像无会话关联 + App 级 transport WS 单字段覆盖（旧 WS 泄漏 + 双事件流） | ✅ 已修：connectEventsWs 关旧 WS + onclose 按引用判断（WS 关旧消除镜像误判根因） |
| 6 | 🟡 | resetTaskState 无条件保留 session_id → WAITING 态复用死锁 | ✅ 已修：WAITING/STUCK 态清空 session_id（+ 测试） |
| 7 | 🟡 | trace-recorder dispose 不 flush + resetTaskState 不发事件 → 根 span 合并 | ✅ 已修：dispose 先 flush 进行中 span；结论延迟关根（微任务）已覆盖 run2 串根 |
| 8 | 🟡 | spanId 进程内自增 → 跨进程重启同文件碰撞（消费端 Map 去重后写覆盖） | ✅ 已修：spanId 加进程启动随机前缀 |
| 9 | 🟡 | run() 复用路径无测试（复用失败→fallback / 镜像 / WAITING 保护） | ✅ 已修：补 3 条测试 + InMemoryTransport 加 failPromptOnCall |
| 10 | 💭 | goalStart 仍每次 sessionNew（与复用动机并存） | 📋 spec 注明 goal 与 run 语义差异 |
| 11 | 💭 | 镜像判定进适配层（违反"纯适配层零业务判定"决策 4） | 📋 design 已注明"client 作为最简消费方落地" |
| 12 | 💭 | transport 错误无 .code 属性 → serve 兜底吞错误码 | ✅ 已修：transportError 辅助（sessionNew/Fork/request 三处） |
| 13 | 💭 | activeSessionId 只写不读死字段 | ✅ 已删 |

## agent-43 发现与处置（文档/流程）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | 会话复用整体跳过 Plan 阶段（plans/ 无对应 plan） | ✅ 已修：补 plans/15-session-reuse.md |
| 2 | 🔴 | spec 决策表未同步（"改了决策没更新 spec = 文档腐化"） | ✅ 已修（同 agent-42 #1） |
| 3 | 🔴 | 提交前未做对抗式审查即提交（12-trace + 9aa8926） | ✅ 本报告即补做；机制加固见 §机制加固 |
| 4 | 🟡 | design 终态自相矛盾（标题/场景/决策表/Scope 表/反模式对照残留） | ✅ 已修（同 agent-42 #1） |
| 5 | 🟡 | 过程性时间戳写进功能性文件 + 修复未提交（重复踩坑 2026-08-09-self-discipline-review L28 同款） | ✅ 已修：删日期保留内容（早前已提交前清理） |
| 6 | 🟡 | postmortem 缺失（trace / session-reuse） | ✅ 本文件 + postmortem 成对落盘 |
| 7 | 🟡 | plan 编号冲突（12-trace 与 12-shell-self-discipline 撞号） | ✅ 已修：git mv 12-trace → 14-trace（13 已占用） |
| 8 | 🟡 | 14-trace plan 声称 module-boundaries 红线未落地（消费端仅 node 内置） | ✅ 已修：plan 措辞改"已验证无需登记" |
| 9 | 💭 | spec 落点锚点悬空（§会话管理/§判定边界在 design 不在 spec） | 📋 落盘追踪（低优先） |
| 10 | 💭 | Blocked by 格式不统一 / pi-acp-server design 相对路径 | 📋 落盘追踪（低优先） |

## 处置明细（文档三件套同步）

- `specs/modules/openhands-client.md`：决策表「小脑语义」→ 会话复用（引用 session-reuse.md 用户拍板）；决策过程 #5/#6/#7 推理同步（#7 client scope 保留"App 工厂 + call 级实例"——复用的是 kimi 会话身份非 client 实例）
- `designs/openhands-client.md`：标题/场景/终态图/决策表/判定链/边界表/Scope 归属表/反模式对照/关键流程时序图五处残留全同步
- `designs/openhands-serve.md` + `specs/modules/openhands-serve.md`：serve 继承表述（"小脑一次性执行器语义" → 会话复用）
- 历史快照（plans/03、audits/2026-08-08-*）保留原样（决策时点快照，不改写历史）

## 机制加固（checklist 为何没生效 → 堵洞）

**两层原因**：
1. **清单缺项**：plan 模板完成 checklist 无"对抗式审查已执行"项 → plan-ticket-closure 引擎无物可查
2. **勾选诚实性**：勾不勾靠 AI 自觉（SKILL L179「逐项实际核对」是 📖 软约束）

**修复**：
- `plans/template.md` + `plans/README.md`：完成 checklist 加 `- [ ] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan）` → plan 标"已完成"但该项未勾 = check error（程序强制）
- 治本（勾选诚实性）需客观证据（audits 报告存在性校验），另行拍板

## 合规确认（做得对的）

- 状态机合法性：FINISHED→IDLE→RUNNING 链合法，测试 27 passed
- session_id 保留方向正确（与 session-reuse.md 决策 #3 "id 持久、任务状态每轮重置"一致）——问题只在文档同步不在行为
- 判定权/事件透传保持（request_permission/observation 原样 emit、approvePermission 显式 sessionId）
- trace-recorder 失败隔离/孤儿容忍/append-only 单 JSONL 达成
- verify 全绿（本轮修复后重跑确认）

## 统计

| 级别 | 数量 | 处置 |
|------|------|------|
| 🔴 阻塞项 | 5 | 全部修复 |
| 🟡 建议项 | 12 | 11 修复，1 落盘追踪（goal 复用语义注记） |
| 💭 小改进 | 5 | 2 修复（错误码/死字段），3 落盘追踪 |
