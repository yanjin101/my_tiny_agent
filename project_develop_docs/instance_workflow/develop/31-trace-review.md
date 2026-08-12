# Instance Workflow: 31-trace-review — mytiny-trace review 子命令（复盘聚合器）

> 创建日期: 2026-08-11 21:55
> 场景: 任务级执行依据（develop-workflow Step 0 实例化）——review 复盘聚合器（原项目 review.ts 未移植）落地：mytiny-trace review 子命令，读 trace 聚合重要指标供大脑做 C1-C4 判定（workflow 迭代闭环）。

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | ✅ 已完成（specs/trace.md「review 复盘聚合」节，check 通过） |
| Design | ✅ 已完成（designs/trace.md「review 复盘聚合」节，check 通过） |
| Plan | ✅ 已完成（plan 31 批准 + 认领 + 标"已完成"） |
| Implement | ✅ 已完成（coder agent-107：review.ts + reviewCommand + 测试 26 通过） |
| Review | ✅ 已完成（agent-108 对抗式审查：🔴 无，🟡/💭 全处置） |
| Verify | ✅ 已完成（verify --strict 全绿 + postmortem 成对落盘） |

## 本任务判据/验收要点

1. `mytiny-trace review <traceId>` 子命令：读 trace（conversations/ 或 agent_core/）→ 聚合重要指标 → JSON 输出（CLI Harness 契约）
2. 聚合指标（对齐原项目 review.ts ReviewResult）：totalMs / stepCount / avgStepMs / slowestTools（top5）/ failedTools / perceiveQuality（screen_perceive* ocr_count/errHits）/ toolCallCounts / workflowVersion（run 根 attrs）
3. 根 span 找法：`kind === "run"`（plan 30 改名后，原 review.ts 是 subagent）
4. 确定性占比 trivial：只做指标记录，**不做 C1/C4 程序预判、不做跨轮对比**——C1-C4 判定全靠 agent
5. 行为规范：agent 修改 workflow 前先 review 拿证据（有理有据）——软约束，写入 review 说明/workflow 纪律
6. 测试 + README 同步；verify --strict 全绿

## 关键决策/上下文（防压缩丢失）

- **拍板（2026-08-11 用户）**：
  - review 放 **mytiny-trace 子命令**（built-in-cli/trace/）——读 trace 是消费端本职，CLI Harness JSON 输出供大脑程序化消费
  - **混合驱动**：确定性工程只做指标聚合（trivial，重要信息指标记录）；C1-C4 判定/修订方向**全靠 agent**（动态决策）——"确定性过程的占比要尽可能 trivial 做好重要信息指标的记录 不要复杂化 剩下的靠agent能来判断"
  - 行为规范：确保 agent 修改 workflow 有理有据（review 指标 = 证据）
- **原项目参考**：`openhand_service/review.ts`（analyzeTrace，ReviewResult 字段）+ design §8.6 策略迭代闭环（C1-C4）+ §8.7 workflow 版本块（闭环记忆）
- **plan 30 适配**：根 span `kind === "run"`（原 subagent）；目录 `conversations/`；Span 类型在 built-in-cli/trace/src/types.ts（格式事实源，review 同包直接聚合）

## 待确认项

- 行为规范（agent 修改 workflow 有理有据）的落点：软约束写入哪（trace README / e2e-supervision skill / workflow 版本块纪律）——最小化，用户说"剩下的靠 agent"
