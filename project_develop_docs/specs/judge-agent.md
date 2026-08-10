# judge agent 规格（独立验证 agent 验收大脑任务）

> 创建日期: 2026-08-10 03:29
> 场景: 大脑（kimi acp session）执行任务后需要验收。官方 goal 循环的 judge（judge_llm = agent.llm gpt-5.5）无 API key 认证失败（AuthenticationError → goal interrupted）；且官方 judge 只"看 transcript 猜"不可真验证。用户拍板：**专门 spawn 一个独立的 judge agent（第二个 kimi session），给它验证工具，大脑完成任务后由它专门执行验证**——不信任大脑结论、不依赖官方 LLM judge。

## 业务场景

大脑执行完任务后，由**独立的 judge agent**（kimi acp 会话，可复用）用 **trace 分析证据**（errHits/工具统计，A 方案唯一证据源）实际核验大脑产物，输出验收判定。替代官方 goal 循环的 LLM judge（需 key、只看 transcript、不可真验证）。

## 功能范围

### 什么要做

- **judge agent session**：agent-server spawn 第二个 kimi session（同大脑 acp 配置，deepseek-v4-flash），**可复用**（resume 同 session，kimi 历史累积 = 验证标准/风格稳定）
- **验证触发（手动，用户拍板"先第一种"）**：主 agent 从事件流感知大脑完成（execution_status → finished）→ **手动调 judge**（spawn 或 resume judge session + 发验证消息）
- **judge 证据源（A 方案，2026-08-10 用户复核拍板）**：**只注入 trace 分析**（mytiny-trace 的 errHits/工具统计——机器记录的确定性证据）；**不注入大脑事件流**；judge 无 bash/read 越权面（kimi 会话内置工具暂无法硬禁 → 验证消息内纪律软约束提醒"只以 trace 判读，不越权访问文件/命令"）
- **验证输入**：验收标准（acceptance）+ trace 分析（errHits/工具统计）
- **verdict 回主 agent**：judge 验证输出（完成/缺什么 + 证据）

### 什么不做（Out of Scope，必填）

- **不做事件驱动自动触发**（用户拍板先手动——openhands-mcp 无 goal 完成事件，自动化 watcher 后续再议）
- **不改官方 goal 循环**：不走官方 judge（LLM 审计），大脑执行用 session 驱动（sessionNew + prompt）或官方循环（若用官方循环，judge_llm 仍会认证失败——大脑执行形态后续定）
- **不新增 agent runtime**：judge agent 与大脑同为 kimi acp（复用现有配置）
- **不做 goal stop 触发 judge**：stop 是打断语义（interrupted 可 resume），非完成——触发点是完成事件

## 约束

- judge agent 与大脑都用 kimi acp（`acpCommand: ["kimi", "acp"]`，acp_model deepseek-v4-flash）
- judge 验证基于**trace 分析（errHits/工具统计）的确定性证据**（A 方案唯一来源），不信任大脑结论自述
- 无 goal 完成事件驱动——触发权在主 agent（手动）
- 遵守模块依赖红线；不硬编码路径

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 验收主体 | **独立 judge agent**（第二个 kimi session，带工具）替代官方 LLM judge | 用户："专门spawn 一个judge agent 给这个judge agent提供工具 在大脑完成任务的时候专门执行验证"。官方 judge 需 key（AuthenticationError）+ 只看 transcript 不可真验证 | 业务场景 / 功能范围 1 |
| 验证触发 | **手动**（主 agent 感知完成 → 调 judge） | 用户："可以 先第一种"（手动）；openhands-mcp 无 goal 完成事件驱动 | 功能范围 2 / 决策过程 2 |
| 触发时机 | **完成事件**（事件流 finished），非 goal stop | 用户："stop是打断的意思吗 我理解错了"——stop = 打断（interrupted 可 resume），完成 = 自然跑完 | 功能范围 2 / 决策过程 3 |
| judge 模型 | **kimi acp**（同大脑配置） | 用户："都要kimi acp啊 kimi已经配好了" | 约束 |
| judge 工具面 | **参考原项目（trace 分析——A 方案唯一证据）** | 用户："1 参考原项目"——原项目 review.ts 分析 trace 统计 errHits/工具调用；A 方案收敛：不注入事件流（决策 6 推翻） | 功能范围 3 |
| 看大脑事件流 | ~~judge 工具之一~~ → **不注入（A 方案，2026-08-10 推翻）** | 原拍板"4 能 这就是judge的工具之一"；用户复核"judge agent越权了吗 他不应该只能用trace工具 以trace为证据判断是否完成吗"——事件流注入 + bash/read 放大了 judge 权限边界；**trace（机器记录的 errHits/工具统计）是判断"是否完成"的收敛确定性证据**，judge 只以 trace 判读 | 功能范围 3 / plan 21 |
| 会话复用 | spawn / resume 复用 judge session | 用户："spawn或者resume复用judge agent"；kimi 历史累积 = 验证标准稳定 | 功能范围 1 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **openhands-mcp 对 agent-server 的双 session 操作**上测试：建大脑 session（已知可通）→ 大脑执行完成 → 建/resume judge session → 发验证消息 → judge 输出 verdict。

- **验证点 1（judge spawn/resume）**：judge session 可建、可 resume（同一 session 复用，kimi 历史累积）
- **验证点 2（judge 以 trace 为证据）**：judge 验证消息含 trace 分析（errHits/工具统计），不注入事件流（A 方案）
- **验证点 3（防作弊）**：judge 验证基于 trace 证据（机器记录），大脑结论自述的 errHits 与 trace 记录不一致时判定不通过
- **验证点 4（手动触发）**：主 agent 感知大脑 finished → 手动调 judge → 拿到 verdict

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 验收主体 | 官方 goal judge / 独立 judge agent | 独立 judge agent | 官方 judge 需 key（AuthenticationError 实测）+ 只看 transcript；独立 judge agent 有工具能真验证、防作弊、可复用 |
| 2 | 触发方式 | 事件驱动自动 / 手动 | 手动（先第一种） | openhands-mcp 无 goal 完成事件（查证：事件流只有 goal.start/stop/resume 动作记录）；手动先跑通流程，自动化后议 |
| 3 | 触发时机 | goal stop / 完成事件 | 完成事件 | 用户澄清：goal stop = 打断（interrupted 可 resume），非完成；完成 = 事件流 finished |
| 4 | judge 模型 | 独立配置 / kimi acp | kimi acp | 用户："都要kimi acp kimi已经配好了"——复用现有配置零新依赖 |
| 5 | 工具面 | 自建 / 参考原项目 | 参考原项目 | 原项目 review.ts 已有 trace 分析（errHits/工具统计），直接参考移植 |
| 6 | 看大脑事件流 | 不可 / 工具之一 | 工具之一（**后由 A 方案推翻，见决策表 6**） | 用户确认能看，作为 judge 验证的证据来源之一；2026-08-10 复核推翻——trace 唯一，不注入事件流 |

## 接口定义

```
# 手动验证流程（openhands-mcp 或直接 client 调用）
1. 大脑 session：sessionNew(cwd, acp kimi) → sessionPrompt(objective) → 事件流观察 → finished
2. judge session：sessionNew(cwd, acp kimi) 或 resume（复用既有 judge session）
3. 发验证消息：sessionPrompt(judge, "验收标准 + trace 分析证据 + 验证要求（A 方案：只以 trace 判读，不越权）")
4. verdict：读 judge 会话最终输出（验证结论 + 证据）
```

## 成功标准

- [x] 大脑 session 执行完成（事件流 finished，已实测通）
- [x] judge session 可 spawn、可 resume（复用，kimi 历史累积）——plan 20 冒烟 spawn + 单测复用分支
- [x] judge 以 trace 为唯一证据（A 方案：errHits/工具统计注入，不注入事件流）——plan 21
- [x] 主 agent 手动触发 judge 后拿到 verdict（完成/缺什么 + 证据）——plan 20/21
- [x] 防作弊：judge 判定基于 trace 机器记录，不信大脑结论自述
- [x] `npm run check` 通过（--strict 全绿）

## 待办/开放问题

- 大脑执行形态：官方 goal 循环（judge_llm 仍认证失败）vs session 驱动（sessionNew+prompt）——若用官方循环需解决 judge_llm key
- ~~judge 验证消息的模板（验收标准如何表达，让 judge 知道验证什么）~~ → **已落地（plan 20）**：design §3 验证消息模板 + verdict JSON 结论模板（design §2，`openhands-mcp judge` 内置）
- ~~judge 工具面的具体实现（读事件流/trace 的工具：复用原项目 review.ts 还是新建）~~ → **已落地（plan 20/21）**：trace 分析注入（mytiny-trace show --json，errHits/工具统计——A 方案唯一证据；事件流注入已按 A 方案移除）
- 自动化触发（watcher 订阅事件流 finished → 自动调 judge）列为后续
