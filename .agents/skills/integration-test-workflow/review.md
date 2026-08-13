# Stage 3 — Review（收尾：复盘判定 + 回归）

> 本阶段回答：测试跑完了怎么收？——用证据判定是否需要优化测试 workflow，不需要则全量回归收尾。

## Step 4.5：复盘判定（证据驱动优化——有理有据）

- 测试完成后，**用证据判定是否需要优化测试 workflow**（不是"感觉"）：
  - 可量化指标：trace 复盘聚合（e2e 场景 = `mytiny-trace review <traceId>` 拿 totalMs/avgStepMs/failedTools/perceiveQuality 等，见 `built-in-cli/trace/README.md` review 节）/ 日志 / 判据统计
  - 判定内容：跑得怎么样（耗时/失败）→ 是否值得优化 → 往哪个方向（C1 收益递减 / C2 卡点 / C3 回归 / C4 预算上限——策略迭代闭环，designs/trace.md §8.6）
- **行为规范（软约束）**：优化 workflow 前必须有 review 证据（指标变化对比），无证据不得修改——有理有据
- 不需要优化 → 直接进 Step 5 回归

## Step 5：回归

- 全量 `npm run verify`（--strict）不破
- 变更/坑记录落盘（`develop-workflow` 对话纪律：坑讨论即时落盘 devlogs）

## Red lines (this stage)

1. 优化 workflow 前必须有 review 证据（指标变化对比），无证据不得修改
2. 全量 verify（--strict）不破才算收尾；变更/坑记录落盘 devlogs
