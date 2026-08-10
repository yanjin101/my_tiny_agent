# 2026-08-10-subagent-timing-review 审查报告

> 时间：2026-08-10
> 场景: plan 24（监督纠偏演进——去超时定时轮询 + 会话复用 + 证据软约束）闭环前双路对抗式审查
> 审查范围：serve.ts GET 去挂起 / supervisor-bridge.sh v2（轮询/复用）/ subagent-mcp 描述去 timeout / 测试 / spec + design + plan
> 审查方式：openhandsserve-reviewer（代码 1🔴+3🟡+7💭）+ openhandsserve-doc-reviewer（流程 1🔴+3🟡+3💭）
> 状态：全部处置完成，plan 24 闭环

## 总体评价

去挂起演进实现正确（querySubagent 单次查询、GET 无 timeout、SUBAGENT_WAIT_TIMEOUT_MS 保留仅 judge/check），证据软约束落地（任务书 trace 自取），桥 v2 轮询/复用语义清晰。双路审查抓到 2 个 🔴：代码侧**重复 task_id 死循环**（实测复现，正是本 plan 要消灭的挂起形态）、文档侧**"命名现状 A"决策未登记 spec**（用户拍板但持久事实源缺失）——均已处置。

## 🔴 阻塞项（2 项，已修）

| # | 问题 | 位置 | 处置 |
|---|------|------|------|
| 1（代码） | **轮询模式重复 task_id → 监督桥永不退出**（DONE_LIST 跳过不递减 REMAINING → 死循环，实测 `a a` exit 124——违反正计划"去挂起"+「全部完成 exit 0」契约） | supervisor-bridge.sh:91-122 | ✅ 入口去重（sort -u）+ 测试补（重复 id exit 0）；真实复现 exit 0 仅 1 次查询 |
| 2（文档） | **"命名现状 A"决策未登记 spec 决策表**（judge 混用验证裁决+监督纠偏不拆分——用户拍板"可以就a了"但全库仅 plan 24 命中） | subagent-bridge spec 决策表 | ✅ 补"命名现状"行（含原话 + 落点 plan 24 + 后续 steer 演进注记） |

## 🟡 建议项（6 项，全部已处置）

| # | 问题 | 处置 |
|---|------|------|
| 1（代码） | subagent MCP 工具描述/README 残留 `?timeout=<ms>` 有界挂起（与 plan 24 矛盾，误导大脑误判） | ✅ 描述改"单次查询 + while 定时轮询"；schema 删 timeout；README 同步；测试断言加强（无 timeout 属性） |
| 2（代码） | 测试缺口：服务不可达/重复 id 分支无用例（🔴-1 漏网直接原因） | ✅ 补 2 用例（连接拒绝不误判完成 / 重复 id 去重 exit 0）——serve 35 绿 |
| 1（文档） | design 三件套未同步（brain-subagent §1/§3 长轮询/timeout 残留 + subagent-bridge 无演进） | ✅ design 两文件同步（去挂起/轮询/复用/证据软约束决策表 + 桥生命周期演进） |
| 2（文档） | plan 24 未记录委托机制 | ✅ plan 变更范围补"委托 coder subagent（agent.md 作任务书）+ 主 agent 验收" |
| 3（文档） | 前置条件 [x] 失实（design 未落盘勾了） | ✅ design 落盘后前置条件成立（决策先于实现登记） |
| 4（文档） | checklist item 1 漏"命名现状 A" | ✅ 补项（含原话） |

## 💭 观察（10 项，登记）

1. parse_poll 解析器缺失（node 不可用）→ 静默无限轮询（概率低，登记）
2. 混合参数静默降级（task-1 --check → ARGS 丢弃无提示）——登记
3. 会话文件无失效机制（监督者卡死 → 每次等满 320s）——登记后续迭代
4. 并发 --check 双 spawn（单实例软约束边界，可接受）
5. POLL_INTERVAL 非法值紧循环空转（默认 30 正常路径无碍）
6. serve 永久不可达轮询无重试上限（"跳过本轮继续轮询"语义，文档注明）
7. serve.test 截断 200 字符魔法数（任务书再增长会静默失效）——登记
8. 证据软约束与"无越界+证据→假阳性"待办交互（任务书鼓励 trace 自取增大假阳性风险）——plan 24 未回应，登记暂缓
9. 轮询模式 REMINDER 输出执行者结论 vs 检查模式监督者提醒语义不同——README 已分别描述
10. subagent-bridge spec 成功标准未勾（历史惯例）——随 plan 24 补勾

## 合规确认（审查肯定项）

- ✅ 去挂起彻底（querySubagent 无挂起循环、GET 无 timeout、ERR_SUBAGENT_TIMEOUT 零引用）；SUBAGENT_WAIT_TIMEOUT_MS 保留仅 judge/check
- ✅ 状态机对齐（SUBAGENT_NON_TERMINAL 与 run-subagent 骨架一致）；错误码透传
- ✅ 证据软约束落地（任务书 trace 自取，serve 不注入）；桥 v2 轮询/复用/重启提醒双落点（CLI/MCP 措辞不混写）
- ✅ 决策登记 3/4 含用户原话 + 命名现状 A 补登；doc-order；收尾顺序纪律内嵌（先落盘后勾选）
- ✅ 全量 npm test（serve 35 + subagent-mcp 12 + judge 25）+ typecheck + `npm run check -- --strict` 全绿
- ✅ 术语/路径/no-user-path/no-process-timestamp/baseline 只减不增

## 统计

| 级别 | 原数量 | 已处置 |
|------|--------|--------|
| 🔴 阻塞项 | 2 | 2/2 |
| 🟡 建议项 | 6 | 6/6 |
| 💭 观察 | 10 | 登记留档 |

> 关键教训：**入口输入必须去重**（重复 task_id 死循环——监督桥契约"全部完成 exit 0"被破坏，且复刻了本 plan 要消灭的挂起形态）；**用户拍板决策必须落 spec 持久事实源**（"命名现状 A"只写 plan 会被归档丢失——决策登记铁律）。
