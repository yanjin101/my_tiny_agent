# Design: 模块 agent.md（AI 开发指南模板 + check 程序化）

> 创建日期: 2026-08-10 09:45
> 场景: spec modules/agent-md.md 落地——每个 src/ 模块一份 agent.md（进模块先读的 AI 开发指南），配套 check 三项（structure/size/freshness）程序化防腐化。参考 kimi-code 模块 AGENTS.md 模式（research/2026-08-10-0931-module-agent-native-dev.md）。
> 关联 spec: `project_develop_docs/specs/modules/agent-md.md`

## 目标终态

```
src/{module}/
├── agent.md      ← 进模块先读（AI 开发指南：世界观 + 接口规范 + 纪律 + 文档地图，≤60 行）
├── README.md     ← 外部认知（API/用法/架构——保持现状不动）
├── types.ts      ← 类型单一事实源（已有）
└── *.ts / *.test.ts

built-in-cli/check/src/checkers/
├── module-structure.ts  ← 加 requireAgentMd（每个 src/ 模块必须有 agent.md）
└── agent-md-rules.ts    ← 新增：size（≤60 行 + 热路径 ≤15 条）+ freshness（引用真实存在）
```

## agent.md 模板结构（4 节，≤60 行）

```markdown
# agent.md: {模块名}（模块 AI 开发指南——进模块先读）

> 创建日期: YYYY-MM-DD HH:MM
> 场景: {一句话：本模块是什么 + 给开发 AI 的定位}。**本文件可被 coder subagent 加载用于开发委托**（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发，见 README「AI-native 开发机制」）
> 关联 spec: project_develop_docs/specs/modules/{模块}.md（决策表/Scope 原语——本文件引用不复制）
> 关联 README: src/{模块}/README.md（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| {组件} | {App/Session/Agent} | {一句话} |

> 明细见 spec §Scope 原语；本表是高稳定摘要（改 Scope 必须同步本表 + spec）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增 {能力类型} → {落点}（{一句话说明}）
- 新增 {命令/工具/事件} → {注册表/贡献缝}（{开闭原则}）

> 接口签名以 types.ts 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. {纪律 1}（理由一句话）
2. {纪律 2}
...

## 文档地图

- spec: {路径}（决策表/Scope 原语/测试接缝）
- design: {路径}（终态）
- README: {路径}（外部认知）
- 审查专家: .agents/agents/{模块}-reviewer.md（spec 决策表 + 已知坑）
- 已知坑: {坑记录位置或 reviewer 已知坑节}
```

## check 实现

### agent-md-structure（并入 module-structure.ts）

- `cfg.requireAgentMd`（config 加项，**默认 false——试点期间不强制全部；试点验证后翻 true（阶段 C）**）：src/{module}/ 无 agent.md → error `MODULE_AGENT_MD_MISSING`
- skipModules 复用（check/bin/profiles/test 跳过）

### agent-md-rules.ts（新 checker，含 size + freshness）

**size**：
- 行数 ≤60（超 → error `AGENT_MD_TOO_LONG`）
- 热路径规则（`^N. ` 或 `^- [0-9]` 编号规则行）≤15（超 → error `AGENT_MD_TOO_MANY_RULES`）

**freshness**（引用真实存在）：
- 正则提取 agent.md 中引用的**相对路径**（`src/...` / `project_develop_docs/...` / `.agents/...` / 反引号内路径）
- 每个路径 `existsSync(join(rootDir, path))` 校验；不存在 → error `AGENT_MD_STALE_REF`
- 复用 doc-reference-freshness 的路径提取思路（简化版：只查反引号内 `{路径}` 形态，防误报）

**配置**：`check.config.json` 加 `agentMdRules: { enabled, maxLines: 60, maxRules: 15, severity }`

### develop-workflow SKILL 更新

- 「核心流程」Implement 节加：**进模块先读 agent.md**（对齐 kimi-code "follow the nearest AGENTS.md"）
- 「三种 md 文件定位」已有表述，补落地指引：开发本模块代码前先读 `src/{模块}/agent.md`

## 试点模块选择（阶段 B）

| 模块 | 理由 |
|------|------|
| `openhands-client` | 最复杂（Scope 原语最丰富：App 工厂/Session 实例/Agent 分区）；reviewer 已知坑最多——agent.md 价值最大 |
| `openhands-serve` | 中复杂度（观测页收编后端点多）；刚做完，知识最新 |
| `ocr` | 独立零依赖模块（边界清晰）；双通道（Paddle/win）纪律明确 |

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| agent.md 模板 + check 程序化 | 不写各模块 agent.md 正文（试点时逐模块提炼，属 plan 步骤） |
| freshness 路径校验 | 不校验语义（符号是否存在由 typecheck 管；agent.md 只查路径） |
| 试点模块 agent.md | 不强制全部 21 模块（阶段 C 另立 plan） |

## 关键流程

```mermaid
flowchart LR
    A[开发某模块代码] --> B[读 src/模块/agent.md]
    B --> C[模块世界观：Scope 归属]
    B --> D[接口规范：新增能力往哪挂]
    B --> E[开发纪律：热路径规则]
    C --> F[写代码]
    D --> F
    E --> F
    F --> G[npm run check]
    G --> H{agent-md 三项}
    H -->|structure/size/freshness 全过| I[提交]
    H -->|违规| J[修 agent.md 或代码]
    J --> G
```

## 设计原则

- **浓缩优先**：≤60 行，AI 读一次能上手——超长 = 没提炼（退回重写，check 强制）
- **引用而非复制**：世界观/接口规范指向 spec/README，不重复正文（防三处漂移）
- **程序化防腐化**：structure/size/freshness 三项全 🔒 check 强制——agent.md 写旧比没有更糟
- **与本体论一致**：README=外部、agent.md=内部、SKILL=方法论，不混职责
