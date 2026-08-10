# 2026-08-10-judge-trace-only-review 审查报告

> 时间：2026-08-10
> 场景: plan 21（judge 证据源收敛为 trace，A 方案——用户复核"judge agent越权了吗 他不应该只能用trace工具 以trace为证据判断是否完成吗"）闭环前双路对抗式审查
> 审查范围：plans/21-judge-trace-only.md、specs/judge-agent.md（决策 6 A 方案登记）、designs/judge-agent.md（trace-only 同步）、src/openhands-cli/{commands/judge,commands/judge.test,agent.md,README}.ts/md、plans/20-judge-agent.md（Blocked by 参照）
> 审查方式：openhandscli-reviewer（代码）+ openhandscli-doc-reviewer（流程），工作区 git diff + npm test/check 实测
> 状态：全部处置完成，plan 21 闭环

## 总体评价

决策 6 A 方案**显式登记合规**（用户原话 + 时间 + 落点，非悄悄改）；代码侧 A 方案落地彻底（--trace 必填 / 事件流注入零残留 / ERR_JUDGE_TRACE_UNAVAILABLE 不降级 / 越权纪律段 / verdict source 限 trace）。双路审查抓到 2 个阻塞项（**冒烟已跑未落盘** + **spec/design A 方案残留与已登记决策冲突**）已全处置。

## 🔴 阻塞项（2 项，已修）

| # | 问题 | 位置 | 处置 |
|---|------|------|------|
| 1 | **冒烟证据未落盘**：plan 21 验收 5 自写"结果落盘记录"，冒烟已跑（trace computer-use-c274cf89 → verdict fail）但全库零命中 | plans/21 L5/L25 | ✅ 状态行 + 验收 5 + Step 3 登记冒烟记录（trace id + verdict fail + 判定依据：trace 分析仅只读统计命令无产物证据） |
| 2 | **spec/design A 方案残留**：spec 约束/测试接缝 VP2/接口定义/待办 + design §1 防作弊/§2 verdict 契约仍写"事件流/命令输出"旧模型，与已登记决策 6 冲突（spec 铁律） | spec L30/53/54/74/91 + design L19/31/46 | ✅ 全局收敛 trace-only（业务场景/约束/决策表工具面/验证点/接口定义/待办 + verdict source 限 trace + 决策过程 #6 注记"后由 A 方案推翻"） |

## 🟡 建议项（7 项，全部已处置）

| # | 问题 | 处置 |
|---|------|------|
| 1（代码） | 唯一证据注入无大小上限（大 trace 撑爆消息/上下文） | ✅ truncateEvidence（>8KB 截断 + 诚实提示）+ 3 纯函数测试 + handler 集成测试 |
| 2（代码） | idle 容忍引入"idle 即完成"盲区（服务器完成标 idle 会等满超时） | ✅ 轮询 idle 时探测 finalResponse 非空即 break + 单测 |
| 3（代码） | trace 解析忽略 --workdir（固定 process.cwd()） | 📖 接受——trace 数据在 CLI 项目根 .mypi/traces（大脑任务产物所在根），workdir 是 judge 会话工作目录；A 方案硬失败设计（无降级），登记 |
| 4（文档） | 委托机制未在 plan 21 记录 | ✅ plan 变更范围补"委托 coder subagent（agent.md 作任务书）+ 主 agent 验收" |
| 5（文档） | idle 白名单修复未登记 plan 变更范围 | ✅ plan 变更范围补 idle 修复 + 小修复自改依据（决策表） |
| 6（文档） | plan 21 关联 design 头部"§1 已同步"措辞不精确（§7 也同步、§1 防作弊行未同步） | ✅ design §1 防作弊行已收敛；plan 关联行已包含 §0-§7 |
| 7（文档） | 审查报告缺 `> 场景:` 头部（agent-67 初稿全角冒号） | ✅ 本报告合并版已含场景行（docCompleteness） |

## 💭 观察（10 项，登记）

1. verdict evidence.source 未在 CLI 层校验"仅限 trace"——软约束靠 prompt + 消费方判读（与"CLI 不做语义判定"边界一致，接受）
2. 测试 fixture 写在真实 .mypi/traces（finally 清理已验证无残留；硬杀进程会残留）——建议独立临时目录（后续优化）
3. 轮询白名单 allowlist：新瞬时态（queued 等）会被当终态提前返回——denylist 更稳（后续优化）
4. design §4/§5 sessionPrompt/sessionListFull 与实现 sessionOps sendMessage/status 命名漂移（plan 20 遗留）
5. loadTraceAnalysis 空输出/非 JSON 两路失败分支无单测（status:"error" 已实测覆盖）
6. plan 21 创建日期（04:10）早于 plan 20 闭环 commit（11:45 git 时间）——时区/时钟差异，doc-order 文档内部一致（spec 03:29 ≤ design 03:40 ≤ plan 04:10）
7. spec 决策过程 #6"工具之一"历史记录——已加注"后由 A 方案推翻"防误读
8. plan 21 Blocked by 用 plan 名（与 plan 20 惯例一致）
9. 审查报告文件名/头部规范——本报告已按 audits 命名
10. trace 截断只截断注入（judge 无 read 工具）——诚实提示截断损失（A 方案边界）

## 合规确认（审查肯定项）

- ✅ 决策 6 A 方案显式登记（原拍板/复核并存可追溯）；doc-order 时序成立
- ✅ 代码与 A 方案一致：--trace 必填 / 旧参数移除（help 契约断言）/ 失败硬报不降级不发消息 / 越权纪律段 / verdict source 限 trace / mytiny-trace status:"error" 检测（exit 0 陷阱已堵）
- ✅ 测试 23 用例全绿（含 truncateEvidence + idle 探测 + fixture 自建自清）；全量 npm test + typecheck + `npm run check -- --strict` 全绿
- ✅ 会话隔离回归（plan 20 🔴-1）：openhands-client 零改动，sessionId 过滤保留
- ✅ 术语/路径/no-process-timestamp 全过；一次一个 plan（20 已完成 21 进行中→已完成）

## 统计

| 级别 | 原数量 | 已处置 |
|------|--------|--------|
| 🔴 阻塞项 | 2 | 2/2 |
| 🟡 建议项 | 7 | 6 处置 + 1 接受登记 |
| 💭 观察 | 10 | 登记留档 |

> 关键教训：**决策登记 ≠ 同步完成**——决策表改了，约束/测试接缝/接口定义/verdict 契约里的旧证据模型不收敛 = 文档自相矛盾（🔴-2）；**冒烟跑完必须当次落盘**（plan 20 状态行先例），否则验收勾选时无证据可依（🔴-1）。
