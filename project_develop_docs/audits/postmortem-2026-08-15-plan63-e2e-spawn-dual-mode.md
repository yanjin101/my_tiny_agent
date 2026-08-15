# Postmortem：plan 63 e2e_spawn 双模式（reuse/new）

> 创建日期: 2026-08-15 10:08
> 场景: plan 63 完成复盘——坑 100（e2e_spawn 复用旧会话污染上下文）根治：双模式（reuse 默认 / new 强制新建）。记录根因链、决策、坑。

## 过程复盘

### 触发源
- e2e 反复出现"大脑不做三分屏"：spawn 后大脑执行旧 goal（检查 mermaid 语法），跳过三分屏第一义务
- 用户质疑："你不是spawn大脑了吗 为什么会有之前的会话记忆呢 spawn的语义不就是新建的意思吗"——**spawn 语义应为新建，但实现复用了**

### 根因链（代码级）
1. `brainStateDir()`（e2e-mcp.ts）返回**固定目录** `{stateDir}/e2e-mcp-brain`（注释声称"每次新建"但目录固定）
2. OpenHandsClient 的 StateStore 从该目录**磁盘恢复旧 session_id**（139998f3）
3. `run()`（commands.ts:125-127）看到 `state.session_id !== null` → **复用**（sessionPrompt 到旧会话）
4. 新 goal 注入进有大量旧历史的会话 → 大脑被旧上下文主导（跳过三分屏）
5. 事件流只有第一条 goal（复用会话 WS 未连接，transport-openhands.ts:155-156 注释明说）

### 关键教训
- **注释声称 ≠ 实现行为**：`brainStateDir` 注释"每次新建"但目录固定 → 实际复用——设计意图与实现不一致
- **spawn 语义被破坏**：e2e_spawn 语义是"新建会话给 goal"，但实现静默复用——用户期望与实现偏差
- **复用机制本身没错**（commands.ts 复用省 prefix cache 是合理决策）——错在**不该复用的时候复用了**（stateDir 固定导致误复用）

### 方案演进（用户拍板）
1. 初提：spawn 前清 state（方案 1）
2. 用户："能不能e2e start有两种方式 一种是复用式 一种是new式的 能不能new的方式实现方案2"——**双模式 + new 用 per-spawn 唯一目录（方案 2）**

## 坑与决策记录

| 项 | 内容 | 预防分流 |
|----|------|---------|
| 坑 100 根因 | brainStateDir 固定目录 → StateStore 恢复旧 session_id → run() 复用 | 🔒 plan 63：mode 双模式 + new 用唯一目录（测试断言 sessionNew 机制）+ W1 非法 mode throw |
| 决策 | e2e_spawn 加 mode（reuse 默认 / new 强制新建） | 📖 spec/design/plan 63 + README 补 mode 参数 |
| 决策 | new 实现 = per-spawn 唯一 stateDir（方案 2） | 📖 spec §核心决策 |
| 审查 W1 | 非法 mode 静默降级 reuse（复现坑 100） | 🔒 显式 throw + 测试断言 |
| 审查 W3 | new 模式资源累积（唯一目录 + transport 不 close） | 📖 plan 63 遗留登记（plan 64 候选） |

## 遗留（独立议题）

- **W3 资源累积**：new 模式唯一目录磁盘膨胀 + 旧 transport 连接累积——清理策略另议（plan 64 候选）
- **端到端回归**：new 模式 spawn → 新会话干净上下文 → 大脑正确执行三分屏第一义务（需经 e2e 工具面验证）
- **注入断链**（e2e 反复出现"下发后等注入不来"）：独立于坑 100，需单独排查 brain-link 注入链路（maybeInjectBrain 节流/熔断/注入失败三选一）

## 结论

plan 63 目标达成：e2e_spawn 双模式落地（reuse 默认省 prefix cache / new 强制新建干净上下文），坑 100 从机制上可避免（new 模式）。关键教训 = 注释声称 ≠ 实现行为（brainStateDir 固定目录导致误复用）——设计意图与实现一致性审查价值凸显。遗留：W3 资源累积 + 注入断链独立排查。
