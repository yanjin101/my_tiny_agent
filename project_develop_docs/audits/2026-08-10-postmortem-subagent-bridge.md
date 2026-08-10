# 2026-08-10-postmortem-subagent-bridge（plan 22 复盘）

> 时间：2026-08-10
> 场景: plan 22（subagent-bridge 通用 subagent 模块——监督桥）闭环后的过程复盘——用户驱动的机制设计（事件驱动监督）+ 审查报错根因 + 坑预防分流
> 关联：plan 22-subagent-bridge（监督端点 + 监督桥 + runSubagent 骨架）
> 审查报告：audits/2026-08-10-subagent-bridge-review.md（成对）

## 1. 过程回顾

用户把 judge 机制泛化为通用 subagent 模块（subagent-bridge）：serve 监督端点（跑监督者 kimi 会话）+ 监督桥 bash（主 agent run_command 后台启动 → 宿主 task notification 事件驱动回主 agent loop）+ judge 骨架泛化（runSubagent）+ CLI 说明（重启义务软约束）。实现委托 coder + 主 agent 真实端到端（监督者会话输出有证据判定）+ 双路审查（1🔴+10🟡+12💭）全处置。

## 2. 设计过程的机制研究（关键决策依据）

- **事件驱动通道**：研究 kimi 原生机制（agent-71）——loop 无"置位信号自动感知"（纯 push 队列，空闲即休眠）；task notification 只限宿主内部（detached 任务终止触发）；真事件驱动外部通道 = kimi web REST（需改运行形态）。**选型**：宿主 task notification（run_command 后台 bash 退出 → notification 注入 loop）——不改运行形态 + 原生事件驱动
- **坑 44/53 边界澄清**（用户纠正）：坑核心是**监督职责归属**（脚本/后台任务不承担监督判断、判断权主 agent）不是技术形态（while vs 长轮询）——监督桥 bash 只做"信号 → notification"传输，判断在主 agent

## 3. 审查报错根因分析（哪些可避免）

| 报错 | 根因 | 能否避免 | 预防分流 |
|------|------|---------|---------|
| **🔴 桥 60s vs 端点 300s 超时预算不一致** | 桥脚本 curl -m 60 随手写，没对齐端点 SUBAGENT_WAIT_TIMEOUT_MS——端到端链路时间预算未统一 | ✅ 能——跨端到端链路（bash → HTTP → LLM 会话）的时间预算必须单一事实源对齐 | 📖 端到端链路时间预算对齐（本报告 + 桥注释标注对齐端点） |
| 🟡 复用路径陈旧结论 | finalResponse = 历史最后一条 finish 文本；复用会话 sendMessage 后旧 finalResponse 非空 → 立即 break 返回上次结论 | ✅ 能——复用语义的"本次产出"判别（记录 prevOutput，探测必须 ≠ 旧值）是基本守卫 | 🔒 已实现（prevOutput 守卫 + 测试 2 组） |
| 🟡 waiting 状态值错 | 白名单写 "waiting"（8 态枚举实际是 waiting_for_confirmation）——枚举值凭记忆没查 types | ✅ 能——状态枚举值必须从 types.ts 引用（Status.WAITING），不手写字面量 | 📖 状态枚举值从 types 引用（本报告） |
| 🟡 门面 bypass | 新公共 API（runSubagent）消费方直接深 import，未走 index.ts 门面 | ✅ 能——新增公共 API 必须门面 re-export + 消费方从门面 import（模块边界契约） | 🔒 module-boundaries 相关；📖 门面单入口原则（本报告） |
| 文档同步缺口（签名/端点枚举/落点） | design/spec 与实际实现漂移（runSubagent 签名、serve 6→7 端点、CLI 说明落点） | ✅ 能——三件套与实现闭环对照（同 plan 20/21 教训：文档跟实现走） | 📖 三件套一致 checklist + 审查捕获 |

## 4. 决策同步

- 事件驱动通道 = kimi 宿主 task notification（研究取证 + 用户拍板；kimi web REST 为备选登记）
- 监督节奏 = 主 agent 处理后重启监督桥（重启义务写 README + 脚本头部注释——软约束）
- judge 骨架泛化 = runSubagent（sessionOps 首参 + 轮询 + 结论；判定留消费方）
- 监督者无证据源（首个场景通用化，零行为数据）——登记后续证据注入
- 桥恒新 spawn（不复用会话）——登记后续复用 + 清理

## 5. 坑预防分流

| 坑 | 分流去向 |
|----|---------|
| 端到端时间预算不一致（🔴） | 📖 本报告 + 桥注释标注对齐端点（320s = 300s + 20s 余量） |
| 复用陈旧结论（🟡-2） | 🔒 prevOutput 守卫已实现 + run-subagent.test 2 组 |
| 枚举值凭记忆（waiting） | 📖 状态枚举值从 types 引用（Status.WAITING） |
| 门面 bypass | 📖 新增公共 API 走 index.ts 门面（模块边界） |
| 监督者无证据源 | 📖 spec 开放问题登记（后续证据注入） |

## 6. 总结

本次价值：**通用 subagent 模块从机制研究到落地**——事件驱动通道（kimi task notification）经研究取证确认可行，监督链路端到端跑通（监督者会话真实检查输出有证据判定），judge 骨架泛化为 runSubagent（judge/监督端点复用）。主要教训：端到端链路时间预算对齐（🔴）、共享骨架轮询语义按全部调用路径验证（复用陈旧/waiting 值）、文档与实现闭环（三件套）。均已分流登记。
