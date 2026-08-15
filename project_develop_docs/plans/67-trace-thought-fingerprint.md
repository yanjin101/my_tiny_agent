# Plan: trace review 思考指纹 + 工具分类占比分析（方案 A）

> 创建日期: 2026-08-15 17:05
> 场景: dsh-anchored-standard 调研（research/2026-08-15-1640-dsh-anchored-standard.md）揭示"思考文本指纹"观测价值（we vs let me 轨迹）。大脑 reasoning_content 已落盘 events/，但 review 拒绝 events 输入且无思考分析——补"思考指纹 + 思考vs工具占比 + 工具分类占比"确定性分析（方案 A 用户拍板：不动 span 树/事件加工层，只扩展 review）。
> 状态：已完成
> 关联 research: `project_develop_docs/research/2026-08-15-1640-dsh-anchored-standard.md`
> 关联实例: `project_develop_docs/instance_workflow/develop/trace-thought-fingerprint.md`
> Blocked by: 无——可立即开工（方案 A 用户拍板）

## 变更范围

- 修改：`built-in-cli/trace/src/review.ts`（新增思考指纹/工具占比分析纯函数 + ReviewResult 扩展可选字段）
- 修改：`built-in-cli/trace/src/index.ts`（reviewCommand 放开 events/ 输入 + 新分析接入）
- 修改：`built-in-cli/trace/trace.test.ts`（新分析断言 + events 输入路径）
- 修改：`built-in-cli/trace/README.md`（review 支持 events + 新指标说明）
- 不改动：span 树结构（conversations/agent_core）、事件加工层（openhands-tools）、trace 其他命令（ls/show/html）

## 验收标准（必填，可验证）

- [x] `mytiny-trace review <events-traceId>` 不再拒绝 events/（当前 ERR_TRACE_NOT_FOUND → 正常返回分析）
- [x] 思考指纹：reasoning_content 流式碎片按时间间隙聚类 → 首句风格（we/let me/其他）+ 词频（we/let's/let me/I 中英文边界匹配）+ p50 块长 + Good. 首行 + 可见回复数（对齐 dsh modeltest 口径）
- [x] 工具分类占比：cu_act（动作）/ cu_observe（观察）/ cu_status（状态）/ cu_memory（记忆）/ 其他 按类别分组调用次数（span 树 + events 两路都有）
- [x] conversations/agent_core 的 review 行为向后兼容（ReviewResult 加可选字段，旧字段不变；补 toolCategoryCounts）
- [x] npm test 全绿 + npm run check --strict 全绿 + npm run verify 全绿（transport flaky 重跑通过）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步（research 报告方法论节已补——modeltest 口径；README 思考指纹节已写）
- [x] 对抗式审查已执行（审查报告落盘 `audits/review-2026-08-15-plan67-trace-thought-fingerprint.md`，结论通过）
- [x] postmortem 已落盘 audits/（`audits/postmortem-2026-08-15-plan67-trace-thought-fingerprint.md`——先审查后复盘）
- [x] 文档三件套一致（README 指标说明 vs 实现一致——formatReview/接口/README 三处同口径）
- [x] 模块 README 同步（trace README review 命令 + 思考指纹节）
- [x] AGENTS.md 结构树 + 移植节奏同步（trace 条目无新命令——review 扩展现有命令）

## 前置条件

- [x] research 已确认（dsh-anchored-standard 调研落盘）
- [x] 方案 A 用户拍板（只扩展 review，不动 span 树）

## 分步执行

### Step 1: review.ts 新增思考指纹 + 工具占比分析

- 文件：`built-in-cli/trace/src/review.ts`
- 改动：
  - `ReviewResult` 加可选字段：`thoughtFingerprint?: { firstStyle: "we"|"let_me"|"other"|null; we: number; lets: number; letMe: number; reasoningChars: number; reasoningBlocks: number }`、`toolCategoryCounts?: Record<string, number>`（cu_act/cu_observe/cu_status/cu_memory/other）、`thoughtVsTool?: { reasoningMs: number; toolMs: number; reasoningRatio: number }`（reasoning 占比——无时序数据时用字符数占比近似）
  - 新增纯函数 `analyzeThoughtFingerprint(events: RawEventLine[] | unknown[]): ...`——从 events 行提取 `reasoning_content`（流式碎片拼接）+ `ACPToolCallEvent`/tool_call 的 toolName → 统计
  - 新增纯函数 `categorizeTools(callCounts: Record<string, number>): Record<string, number>`——按前缀分类（cu_act→动作/cu_observe→观察/cu_status→状态/cu_memory→记忆/其他）
- 验证：单测断言新字段（mock events 含 reasoning_content 碎片 + 工具名）
- 回滚方式：git revert 本步 commit

### Step 2: reviewCommand 放开 events 输入 + 接入分析

- 文件：`built-in-cli/trace/src/index.ts`
- 改动：
  - reviewCommand 中 `trace.group === "events"` 分支改为：读 readEvents → 先跑 analyzeThoughtFingerprint（纯函数，不依赖 span 树）→ 工具占比（events 里 ACPToolCallEvent 提取 tool 名）→ 合并进 ReviewResult；conversations/agent_core 分支保持 analyzeTrace + 可选补 thought（无 reasoning_content 则不填）
  - `--json` 输出含新字段；文本模式 formatReview 加思考指纹/占比行
- 验证：单测 reviewCommand events 输入返回 ok + 新字段
- 回滚方式：git revert 本步 commit

### Step 3: 测试 + README + 全量验证

- 文件：`built-in-cli/trace/trace.test.ts` + `built-in-cli/trace/README.md`
- 改动：测试补 events 输入路径 + 思考指纹/占比断言；README review 命令说明（支持 events + 新指标）
- 验证：`npm test` + `npm run check -- --strict` + `npm run verify` 全绿
- 回滚方式：git revert 本步 commit
