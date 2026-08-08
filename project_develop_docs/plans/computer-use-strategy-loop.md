# Plan: 策略迭代闭环实现（大脑自主优化 workflow + 版本管理）

> 创建日期: 2026-08-05 09:10
> 场景: spec D6 + design §8.6/8.7 定稿后，把"大脑自主优化 workflow"闭环从机制文档落地为代码——e2e 完成后复盘、trace 关联版本、混合触发（cron 30s 看门狗 + 事件重置）、workflow v2（阶段 B Ctrl+P 优先，闭环第一个真实优化案例）。
> 状态：已完成（2026-08-05；trace-recorder workflowVersion + serve 看门狗 2 态 + review 3 用例 + cli 版本提醒 全过，tsc + check 18 项 0 错误；复盘分析器对旧 e2e trace 有效输出：perceive 5.2s/次最慢）
> 关联 spec: `project_develop_docs/specs/computer-use/architecture.md`（D6 策略迭代闭环）
> 关联 design: `project_develop_docs/designs/computer-use/openhands-shell.md`（§8.6 策略迭代闭环 + §8.7 版本管理）

## 变更范围

**修改**：

| 文件 | 内容 |
|------|------|
| `openhand_service/trace-recorder.ts` | subagent 根 span attrs 补 `workflowVersion`（从 client.status().workflow_ref 侧带，格式 `vN`）——复盘按版本聚合耗时 |
| `openhand_service/serve.ts` | 大脑感知混合触发：`eventsSince(seq)` 轮询 + **cron 30s 看门狗**（30s 无事件触发 notify）+ 事件唤醒后重置看门狗计时 |
| `mcp_service/mcp_tools/computer-use/computer_use_goal_runtime/goal_memory/检测mermaid语法/workflow.md` | 升 v2：阶段 B 改为 **Ctrl+P 优先**（输入文件名关键词如 `0154`）→ 文件树逐级找降为回退；变更历史补 v2 条目 |
| `openhand_service/cli.ts` | run 前输出当前 workflow 版本提醒（读 workflow.md 版本块）——"本次跑的是 vN（YYYY-MM-DD 更新）" |

**新增**：

| 文件 | 内容 |
|------|------|
| `openhand_service/review.ts` | 复盘分析器：读 `.mypi/traces/computer-use-*.jsonl` → 输出结构化分析（总耗时/每步耗时分布/失败工具/感知质量指标）——供大脑做 C1-C4 判定 |
| `openhand_service/review.test.ts` | 复盘分析器单测 |

**不改动**：
- `built-in-cli/trace/`——复盘分析是 openhands-client 侧职责（大脑侧工具），不并入 trace CLI（trace 只管数据，分析是策略层）
- 大脑侧 cron 定时任务本身——由主 agent（kimi 宿主）调度，openhands-client 只提供"30s 无事件通知"的能力
- 不引入新依赖（node:fs/node:http 足够）

## 前置条件

- [x] spec D6 已确认
- [x] design §8.6/8.7 已确认（含用户补充：cron 30s + 事件唤醒后重置）

## 分步执行

### Step 1: trace-recorder 补 workflowVersion
- 文件：`openhand_service/trace-recorder.ts`
- 改动：`openSubagent()` 的 attrs 里从 `snap.workflow_ref` 解析版本号——workflow_ref 形如 `workflow:xxx.md` 时无法直接得版本，改为 recorder 构造时接受可选 `workflowVersion`（由 serve/cli 注入，serve 读 workflow.md 版本块）；无注入则不写该字段（向后兼容）
- 验证：trace-recorder.test.ts 补用例（注入版本 → 断言 subagent span attrs.workflowVersion）
- 回滚：git revert 本步骤 commit

### Step 2: serve 混合触发（cron 30s 看门狗 + 事件重置）
- 文件：`openhand_service/serve.ts`
- 改动：
  - 现有 `eventTimeoutMs`（默认 10s）保持为长轮询单次超时
  - 新增 `watchdogMs`（默认 30_000）：serve 起 `setInterval` 看门狗，**每 30s 检查一次"距上次事件 ≥30s 且等待队列非空"→ notify**；任何新事件到达时**重置看门狗计时**（清 interval 重建，防事件驱动后 cron 空转重复触发）
  - 看门狗与长轮询协调：长轮询（/api/events）是主通道（事件秒级返回），看门狗只在"30s 完全静默"时兜底唤醒——实现上 watch dog interval 每次触发后清掉重建（即只测一次静默，不持续空转）
- 验证：serve.test.ts 补用例（① 事件到达 → 长轮询立即返回且看门狗重置 ② 30s 无事件 → 看门狗触发返回）
- 回滚：git revert 本步骤 commit

### Step 3: review.ts 复盘分析器
- 文件：`openhand_service/review.ts`
- 改动：`analyzeTrace(traceFile)` → 返回 `{ totalMs, stepCount, avgStepMs, slowestTools: [{tool, count, avgMs}], failedTools: [{tool, count, status}], perceiveQuality: {ocrCountAvg, errHitsNonEmptyCount} }`——从 span 数据聚合（复用 trace 格式：span.kind=tool 的 duration/status/attrs）
- 验证：review.test.ts 构造样例 JSONL 断言聚合正确
- 回滚：git revert 本步骤 commit

### Step 4: workflow v2（阶段 B Ctrl+P 优先）
- 文件：`mcp_service/mcp_tools/computer-use/computer_use_goal_runtime/goal_memory/检测mermaid语法/workflow.md`
- 改动：
  - 版本块 v1 → v2，变更历史加：`v2（2026-08-05）：阶段 B 优先 Ctrl+P 输文件名（trace 显示 v1 文件树逐级找 23 次/253s，Ctrl+P 实测一次成功——坑 42）`
  - 阶段 B 改写：状态判断 `screen_window_title` 不含目标 → **先 Ctrl+P**（`screen_hotkey ctrl+p` → `screen_type` 输入 `0154`/`openhands` → Enter）→ `screen_window_title` 确认；Ctrl+P 失败（≤2 重试）→ 才回退 tab/文件树逐级找
- 验证：`node --check` 无（md 文件）；人工 review 阶段 B 逻辑顺序
- 回滚：git revert 本步骤 commit

### Step 5: cli.ts run 前版本提醒
- 文件：`openhand_service/cli.ts`
- 改动：run 命令执行前读 `workflow.md` 版本块（`> 版本: vN` 行），log 输出"本次跑的是 vN（YYYY-MM-DD 更新：<变更历史最新条目>）"
- 验证：cli.test.ts 补用例（mock workflow 文件 → 断言 log 含版本号）；手工 `computer-use run` 看输出
- 回滚：git revert 本步骤 commit

### Step 6: 注册测试 + 全量验证
- 文件：`test/run-all.ts`
- 改动：注册 review.test.ts
- 验证：
  1. `npx tsx --import ./bin/register-raw-text-loader.mjs test/run-all.ts`（全量）
  2. `npx tsc --noEmit`
  3. `npm run check`
  4. 手工：`mypi-trace show computer-use-9de97a06` 仍正常（workflowVersion 可选字段向后兼容）
- 回滚：git revert 本步骤 commit

## 完成标准（闭环）

1. `test/run-all.ts` 全过（含 review 用例 + trace-recorder workflowVersion 用例 + serve 看门狗用例）
2. `npm run check` 0 error
3. 复盘分析器能对旧 e2e trace（computer-use-9de97a06.jsonl）输出有效分析（总耗时/最慢工具/感知质量）
4. serve 起后：有事件秒级返回、30s 静默看门狗兜底、事件后看门狗重置（单测覆盖）
5. workflow v2 版本块含变更历史（Ctrl+P 优先 + 数据依据）
6. `computer-use run` 输出前提醒"本次跑的是 v2（2026-08-05 更新）"
