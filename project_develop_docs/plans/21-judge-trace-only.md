# Plan: 21-judge-trace-only — judge 证据源收敛为 trace（A 方案）

> 创建日期: 2026-08-10 04:10
> 场景: plan 20 交付后用户复核 judge 权限边界——"judge agent越权了吗 他不应该只能用trace工具 以trace为证据判断是否完成吗"。拍板 **A 方案**：judge 只以 trace 分析（errHits/工具统计，机器记录）为唯一证据判断是否完成；**不注入大脑事件流**；bash/read 越权面暂无法硬禁（kimi 会话内置工具）→ 验证消息内纪律软约束提醒。spec 决策 6 已登记推翻。
> 状态：已完成（2026-08-10 委托 coder subagent 实现 + 主 agent 验收：真实冒烟 verdict fail（trace computer-use-c274cf89，判定依据 trace 分析仅只读统计命令无产物证据）+ 对抗式审查 2🔴+7🟡+10💭 全处置 + 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/judge-agent.md`（决策 6 A 方案已登记）
> 关联 design: `project_develop_docs/designs/judge-agent.md`（§0/§1/§3/§4/§5 已同步）
> Blocked by: 20-judge-agent（已完成——judge CLI 基础）

## 变更范围

- 新增/修改文件：
  - `src/openhands-mcp/commands/judge.ts`（移除大脑事件流注入 + `--brain-session`/`--events-limit` 参数；`--trace` 改必填；trace 分析失败 → `ERR_JUDGE_TRACE_UNAVAILABLE`（不降级路径注入）；验证消息模板加"越权纪律"段；trace 证据 >8KB 截断（审查 🟡-2）；轮询 idle 时探测 finalResponse 非空即 break（审查 🟡-3））
  - `src/openhands-mcp/commands/judge.test.ts`（更新：trace fixture + 消息断言无事件流 + truncateEvidence/idle 探测用例；共 23 用例）
  - `src/openhands-mcp/agent.md`（错误码补 TRACE_UNAVAILABLE + trace 唯一证据）
  - `src/openhands-mcp/README.md`（judge 描述 + 错误码同步）
- **实现方式：委托 coder subagent**（agent.md 作任务书，plan 21 契约）→ 主 agent 验收（抽查 + 真实冒烟 + idle 误判修复——idle 白名单一行修复属"小修复可自改"决策表范围，已自改 + 补单测）
- 不改动：openhands-client（sessionOps 保留——judge 会话管理仍用；事件流读取能力保留给其他消费方）；壳/kimi；spec/design 已同步

## 验收标准（必填，可验证）

- [x] 1. `judge --acceptance --trace` 必填校验：缺 trace → `ERR_MISSING_JUDGE_TRACE`；`--brain-session`/`--events-limit` 参数移除（help --json 无）
- [x] 2. 验证消息含 trace 分析证据 + 越权纪律段（"只以 trace 判读，不越权 bash/read"），**不含事件流内容**（单测断言）
- [x] 3. trace 分析失败 → `ERR_JUDGE_TRACE_UNAVAILABLE`（不降级注入路径——judge 无 read 工具，且不发消息）
- [x] 4. spawn/复用/verdict 解析/超时/终态快速失败/idle 探测用例保留全绿（23 用例）
- [x] 5. 真实冒烟：trace `computer-use-c274cf89-a84e-4111-85f3-6091c78aea76` → **verdict fail**（判定依据：trace 分析显示仅 find/echo 只读统计命令、无产物生成证据——trace 证据驱动，evidence.source 全为 trace）——见 Step 3
- [x] 6. 全量 `npm run verify`（--strict）全绿 + 对抗式审查（2🔴+7🟡+10💭 全处置）+ postmortem 闭环（audits 成对）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策 6 A 方案 + 功能范围 3 + 成功标准 + 约束/测试接缝/接口定义/决策过程残留收敛——已全部 trace-only）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-judge-trace-only-review.md，2🔴+7🟡+10💭 全处置）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-judge-trace-only.md（成对——先审查后复盘，勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留——A 方案残留全收敛 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-mcp judge 描述 + 错误码）
- [x] AGENTS.md 结构树 + 移植节奏同步（如需——无新目录无需，判断留痕）

## 前置条件

- [x] spec 已确认（决策 6 A 方案，用户 2026-08-10 拍板）
- [x] design 已确认（§0/§1/§3/§4/§5 已同步 trace-only）

## 分步执行

### Step 1: judge.ts 改造（trace-only）

- 文件：`src/openhands-mcp/commands/judge.ts`
- 改动：
  - 参数：移除 `--brain-session`/`--events-limit`；`--trace` 必填（缺 → `ERR_MISSING_JUDGE_TRACE`）
  - 证据：仅 loadTraceAnalysis（--trace 必填）；失败 → `ERR_JUDGE_TRACE_UNAVAILABLE`（不再回退路径——judge 无 read 工具，A 方案无 bash/read 越权面）
  - 消息模板：buildVerifyMessage 签名去 eventsText，加越权纪律段（"只以上面 trace 分析为证据判断是否完成；不要越权 bash/read 访问文件/执行命令——证据已全部注入"）
- 验证：单测更新

### Step 2: 测试更新

- 文件：`src/openhands-mcp/commands/judge.test.ts`
- 改动：消息断言（trace 证据 + 越权纪律 + 无事件流）；缺 --trace → ERR_MISSING_JUDGE_TRACE；删 --brain-session/--events-limit 用例；保留 spawn/复用/解析/超时
- 验证：`npm run test`（judge 相关）

### Step 3: 真实冒烟（trace 证据）

- 动作：跑大脑任务落 trace → `openhands-mcp judge --acceptance --trace <id>` → verdict（trace 证据驱动）
- 验证：verdict 输出记录（落盘 plan 状态行/审计）
- **冒烟记录（2026-08-10 实测）**：trace `computer-use-c274cf89-a84e-4111-85f3-6091c78aea76`（旧端到端任务，7 spans）→ `judge --acceptance "任务应正常完成（工具调用无致命错误，errHits 若有需评估影响）" --trace computer-use-c274cf89...` → **verdict fail**：trace 分析显示仅 find/echo 只读统计命令（两次 subagent 复述相同计数）、无任何产物生成/文件写入工具调用 → 无法判定任务达成（missing：验收标准空/任务目标未体现/产物交付证据缺失）。evidence.source 全为 trace——A 方案证据收敛生效。**另暴露 idle 误判**（spawn 后状态短暂 idle 被终态快速失败提前返回）→ 修复（idle 入白名单 + 探测 finalResponse）+ 单测。

### Step 4: 全量验证 + 文档闭环

- 验证：`npm run verify`（--strict）

### Step 5: 对抗式审查 + postmortem + 闭环

- 文件：audits/2026-08-10-judge-trace-only-review.md + audits/2026-08-10-postmortem-judge-trace-only.md
- 验证：plan 状态"已完成" + 验收全勾 + checklist 全勾

## 回滚方式

- `git revert` 对应提交（judge.ts + 测试可整体回退）
- spec 决策 6 回退 = 还原"事件流为 judge 工具之一"（需用户拍板，A 方案方向已确认）
