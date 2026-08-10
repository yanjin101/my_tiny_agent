# 2026-08-10-subagent-bridge-review 审查报告

> 时间：2026-08-10
> 场景: plan 22（subagent-bridge 通用 subagent 模块——监督桥）闭环前双路对抗式审查
> 审查范围：run-subagent.ts（新）/ judge.ts 骨架化 / serve.ts 监督端点 / supervisor-bridge.sh（新）/ serve.test.ts / run-subagent.test.ts（新）/ README ×2 / spec + design + plan
> 审查方式：openhandsserve-reviewer（代码 1🔴+3🟡+9💭）+ openhandsserve-doc-reviewer（流程 0🔴+7🟡+3💭）
> 状态：全部处置完成，plan 22 闭环

## 总体评价

监督链路实现正确（runSubagent 骨架复用边界清晰、judge 回归零行为变化、桥只传输不判断符合坑 53）。双路审查抓到 1 个端到端可靠性 🔴（桥 curl 60s vs 端点 300s 超时预算不一致——慢检查谎报 serve 不可达 + 孤儿会话）+ 骨架轮询语义缺陷（复用陈旧结论 / waiting 状态值错）+ 门面 bypass + 文档同步缺口，全部处置。

## 🔴 阻塞项（1 项，已修）

| # | 问题 | 位置 | 处置 |
|---|------|------|------|
| 1 | **桥 curl 超时（60s）与端点 subagent 超时（300s）预算不一致**：慢检查 >60s 时 curl 中断谎报"serve 不可达" + 端点侧孤儿会话 | supervisor-bridge.sh:21 + serve.ts SUBAGENT_WAIT_TIMEOUT_MS | ✅ 桥 `-m 320` 对齐端点预算 + 20s 余量；curl exit 28（真超时）独立消息"端点侧 300s 预算未产出结论"，不再归因 serve 未启动 |

## 🟡 建议项（10 项，全部已处置）

| # | 问题 | 处置 |
|---|------|------|
| 1（代码） | runSubagent 未过门面（serve/cli 深 import run-subagent.ts，index.ts 未 re-export） | ✅ index.ts re-export runSubagent/SubagentBridgeError/SUBAGENT_BRIDGE_ERROR_CODES + 类型；serve/judge 改门面 import（全项目无深 import） |
| 2（代码） | 复用路径陈旧结论（finalResponse = 历史最后一条；复用会话 sendMessage 后旧 finalResponse 非空 → 立即 break 返回上次结论） | ✅ sendMessage 前记录 prevOutput；探测非空且 ≠ prevOutput 才算本次产出；finished 未翻转不返回陈旧（守卫优先防陈旧，== 误判等待超时可接受） |
| 3（代码） | NON_TERMINAL 白名单 "waiting" 非法（8 态是 waiting_for_confirmation，可恢复非终态被判终态错） | ✅ 用 Status.WAITING（"waiting_for_confirmation"）替换 |
| 1（文档） | 监督任务书"无越界输出空" vs parseReminder 非空→提醒（实测监督者输出"无越界+证据"→ 假阳性提醒噪声） | ✅ spec 待办登记语义边界（任务书结构化 REMINDER 标记 + parseReminder 按标记解析，后续处置）；plan Step 4 记录端到端语义发现 |
| 2（文档） | plan 22 未记录执行方式（委托 vs 亲为）——AGENTS.md 硬规则 | ✅ plan 变更范围补"委托 coder subagent + 主 agent 验收" |
| 3（文档） | design §5 runSubagent 签名与实现不一致（waitTimeout→timeoutMs + sessionOps 首参 + cwd） | ✅ design §5 同步实际签名 |
| 4（文档） | spec 接口定义含未实现 acceptance 字段；测试接缝"退出码区分"与实现（恒 exit 0 + 前缀）冲突 | ✅ spec 删 acceptance + 测试接缝改"输出前缀区分（REMINDER/ERROR）" |
| 5（文档） | serve 模块 spec/design 未同步监督端点（"6 端点"→实为 7） | ✅ serve 模块 spec 端点枚举补 judge/check + design 端点图补 |
| 6（文档） | 无真实端到端冒烟证据落盘 | ✅ plan 状态行 + Step 4 记录端到端（监督者会话输出有证据判定，spawn 会话 278dcf2b） |
| 7（文档） | design 承诺"run_command 工具描述"落点与实现不符（宿主不可改） | ✅ design §6 改写"README + 脚本头部注释（宿主侧不在本项目范围）"；plan 验收 3 措辞对齐 |

## 💭 观察（12 项，选择性处置）

| # | 问题 | 处置 |
|---|------|------|
| 1 | 死类型 JudgeCheckRequest（声明未引用） | ✅ serve.ts body 用 Partial\<JudgeCheckRequest\> 类型化 |
| 2 | spec acceptance 残留（与 🟡-4 同源） | ✅ 随 🟡-4 处置 |
| 3 | 兜底错误码 ERR_SUBAGENT_BRIDGE 不在 README 清单 | ✅ README 错误码补兜底说明 |
| 4 | 监督者会话无证据源（零行为数据，reminder 是 LLM 自由发挥）——spec 已登记开放问题 | 📖 登记（证据注入是后续必做项） |
| 5 | 桥恒 `-d '{}'` 永不复用会话（每次 check 新增壳会话不清理） | 📖 登记后续迭代（桥持久化 sessionId 复用） |
| 6 | serve.close() 被 in-flight check 阻塞最长 300s | 📖 登记（常驻场景影响小） |
| 7 | timeoutMs 非法参数映射 TIMEOUT 码语义不符（实际不触发） | 📖 登记低优先级 |
| 8 | openhands-client agent.md 未提 runSubagent | ✅ 已补接口规范挂载点 |
| 9 | 轮询中途 status/finalResponse 抛错未归类 | ✅ 新码 ERR_SUBAGENT_BRIDGE_TRANSPORT + wrapTransport 包装；README 补 |
| 10 | spec 状态"草稿"过时 | ✅ 改"已确认" |
| 11 | plan Blocked by 路径格式（非严格路径） | 📖 与 plan 21 同风格，登记 |
| 12 | 桥 curl exit 28 分支无自动化测试（mock 立即响应） | 📖 人工复核，登记 |

## 合规确认（审查肯定项）

- ✅ judge 回归零行为变化（SPAWN/SEND→ERR_OPENHANDS_CLIENT_TRANSPORT、TIMEOUT/SESSION_ERROR→ERR_JUDGE_TIMEOUT，轮询逐行对齐）——judge 25 测全绿
- ✅ 骨架复用边界（runSubagent 只做"会话+任务书+结论"，判定留消费方）；错误透传链完整
- ✅ 坑 53/51/44 落地（桥只传输不判断、短命 task、主 agent 事件驱动）；重启义务双落点（脚本头 + README 🚨）
- ✅ 决策表登记完整（7 条全含用户原话）；doc-order 合规；plan ticket 合规；一次一个 plan
- ✅ no-user-path / no-process-timestamp / term-consistency / module-boundaries 全绿
- ✅ 全量 npm test（judge 25 + serve 20 + run-subagent 10 + 核心）+ typecheck + `npm run check -- --strict` 全绿

## 统计

| 级别 | 原数量 | 已处置 |
|------|--------|--------|
| 🔴 阻塞项 | 1 | 1/1 |
| 🟡 建议项 | 10（代码 3 + 文档 7） | 10/10 |
| 💭 观察 | 12 | 处置 5 + 登记 6 + 人工复核 1 |

> 关键教训：**端到端链路的时间预算必须对齐**（🔴-1：桥 60s vs 端点 300s——监督信号可靠性被破坏）；**共享骨架的轮询语义必须按全部调用路径验证**（🟡-2 复用陈旧结论、🟡-3 waiting 状态值——骨架化把单点逻辑变成共享契约，责任边界扩大）。
