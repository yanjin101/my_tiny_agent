# 调研：MOSS — 通过源码级自改写实现 Agent 行为进化
> 场景: 调研 MOSS 源码级自改写实现 Agent 行为进化

> 来源：arXiv:2605.22794 — MOSS: Self-Evolution through Source-Level Rewriting in Autonomous Agent Systems
> 源码：https://github.com/hkgai-official/Moss（★19）
> 时间：2026-07-28

## 一、核心痛点

> "Autonomous agentic systems are largely static after deployment: they do not learn from user interactions, and recurring failures persist until the next human-driven update ships a fix."

部署后不学习、同样错误反复出现、等人类发版修复。这是所有 Agent 系统的通病，不特定于 mypi。

**本项目的定位：** 构建一个**独立于任何特定 Agent 框架的"大脑"**，通过 MCP 协议对外暴露，让 mypi、Kimi Code 或其他 MCP 客户端都能接入。核心能力是学习用户的习惯和品味，在合适的时机主动注入提醒。

## 二、MOSS 的解法

### 核心流程

```
Agent 执行任务 → 收集生产失败证据 → 批量打包
                                       ↓
                                   多阶段改写管线
                                       ↓
                                   源码级 self-rewrite
                                       ↓
                                   ephemeral worker 回放验证
                                       ↓
                                   user-consent 上线
```

### 四阶段改写管线

1. **Evidence Curation** — 从生产环境自动收集失败轨迹，打 batch
2. **Source-Level Rewriting** — 委托外部编码 Agent CLI 在源码层面修改行为逻辑
3. **Verification** — 在临时 worker 中回放失败 batch，验证修复
4. **Promotion** — 用户确认后，in-place 容器替换，health-probe 回滚保障

### 关键设计

| 特性 | MOSS 做法 | 本项目可借鉴 |
|------|----------|------------|
| 学习信号 | production-failure evidence | 用户纠正记录 + 交互历史模式提取 |
| 存储介质 | 源码（Turing-complete） | MCP Server 自有存储（具体方案待设计） |
| 验证方式 | ephemeral trial workers | LLM 判断匹配 + 人工确认 |
| 上线方式 | user-consent-gated container swap | MCP tool 输出注入到 AI 上下文 |
| 回滚机制 | health-probe 检测自动回滚 | 记录版本化，可回退 |

### 效果

在 OpenClaw 上，四任务平均分从 **0.25 → 0.61**（单轮循环，无需人工干预）。

## 三、MOSS 的"学习信号"机制分析（核心可借鉴部分）

MOSS 最有价值的部分不是它的容器化部署，而是**如何定义和收集"需要学习的信号"**：

### 3.1 信号采集（Evidence Curation）

MOSS 在 Agent 执行轨迹中自动检测三类失败信号：

| 信号类型 | 检测方式 | 本项目对应 |
|---------|---------|-----------|
| 任务失败 | 结果断言不通过 | 用户显式纠正 |
| 行为异常 | 中间步骤偏离预期路径 | AI 生成内容被用户手动修改 |
| 效率低下 | 执行路径存在冗余步骤 | 用户说"不用做这个，直接XXX" |

### 3.2 批处理与去重

MOSS 将同类 failure 打包成 batch 再改写，避免碎片化 patch。本项目也需设计纠正记录的合并/去重策略——同一种错误被纠正多次，应合并为一条"已确认的规则"。

### 3.3 验证闭环（Verification Gate）

MOSS 用 ephemeral worker 回放 batch 来验证改写是否真的修好了。本项目不需要回放，但需要**用户确认机制**——注入的提醒是否有效？用户是否再次纠正？形成闭环。

## 四、与 Supervisor MCP Server 的映射

**核心区别：** Supervisor 不是 mypi 的插件，是一个**独立的 MCP Server**，mypi 和 Kimi Code 都是它的客户端。

```
                    Supervisor MCP Server
                    ┌─────────────────────┐
                    │  用户品味/习惯记忆    │
                    │  (learning engine)   │
                    ├─────────────────────┤
                    │  MCP Resources:      │
                    │  preferences://      │
                    │  MCP Tools:          │
                    │  - inject_reminder() │
                    │  - record_history()  │
                    └──────────┬──────────┘
                               │ MCP 协议
                    ┌──────────┴──────────┐
                    ▼                     ▼
              Kimi Code                mypi
           (MCP client)           (MCP client)
```

| MOSS 概念 | Supervisor MCP Server 对应 |
|----------|--------------------------|
| failure evidence curation | MCP tool: `record_correction(session_context, correction)` |
| source-level rewriting | MCP resource: `preferences://matched` — 返回当前场景匹配的纠正规则 |
| verification | 用户对注入内容的反馈（接受/再次纠正）形成闭环 |
| user-consent gate | 用户写入纠正记录时已隐式授权 |

## 五、MOSS 的限制与 Supervisor 的改进方向

| 方面 | MOSS | Supervisor MCP Server（目标） |
|------|------|------------------------------|
| 适用范围 | 特定 Agent 框架（需容器化） | 任何 MCP 客户端（Kimi Code、mypi、Claude Code 等） |
| 学习粒度 | 源码级改写（大而全） | 行为级注入（轻量、精准） |
| 用户参与度 | 仅 consent gate | 用户主动写纠正 + 反馈闭环 |
| 存储 | 源码（代码仓库） | 用户可读的偏好记录 |
| 部署复杂度 | 高（容器、CI 管线） | 低（MCP Server，单进程） |
| 跨平台 | 绑定特定 Agent 框架 | 协议级通用（MCP 是标准） |

## 六、MOSS 没解决的问题（Supervisor 需要补充的）

1. **用户品味学习** — MOSS 只学"怎么修 bug"，不学"用户喜欢什么风格"。Supervisor 需要能学到用户的习惯偏好。
2. **渐进式学习** — MOSS 是一次性 batch rewrite，Supervisor 需要每次交互都增量学习。
3. **跨 session 记忆** — MOSS 的改写是持久化的，但它的学习信号只在单个 session 内收集。Supervisor 需要跨 session 积累。
4. **轻量部署** — MOSS 太重（容器化），Supervisor 需要轻到在开发机上随手就能跑。

## 七、参考来源

- 论文：https://arxiv.org/abs/2605.22794
- 源码：https://github.com/hkgai-official/Moss
- MCP 协议：https://modelcontextprotocol.io
- PRELUDE/CIPHER（同领域 ICML 论文）：https://arxiv.org/abs/2404.15269 + https://github.com/gao-g/prelude
