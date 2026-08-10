# 模块 AI-native 开发机制可行性分析（kimi-code AGENTS.md 模式 → 本项目）

> 创建日期: 2026-08-10 09:31
> 场景: 用户看到 kimi-code `packages/agent-core-v2/AGENTS.md`，好奇"这个开源项目的模块开发 agent.md 告诉了 agent 模块的基本信息、AI 如何使用接口规范、业务开发过程——本项目有这样的机制吗"，要求进 explore 模式分析模块 AI-native 开发在本项目的落地可行性。

## 1. kimi-code 的机制拆解（研究对象）

### 1.1 分层结构：AGENTS.md 是"入口"，不是全部

kimi-code 的模块 AI-native 开发不是单靠 AGENTS.md，而是**三层嵌套**：

```
根 AGENTS.md（仓库级 hot-path）—— 项目地图 + 硬约束 + 环境要求 + 工作原则
  └─ packages/agent-core-v2/AGENTS.md（模块级）—— 本模块机制浓缩
       └─ .agents/skills/agent-core-dev/SKILL.md（执行层）—— 按开发阶段组织的方法论
            └─ docs/（背景知识，按需读）—— di.md / service-design.md / errors.md ...
```

**分工**（对照本项目"三种 md 文件本体论"）：

| kimi-code 层 | 内容 | 对应本项目概念 |
|-------------|------|--------------|
| 根 AGENTS.md | 项目地图 + hot-path 硬规则 | 本项目 `AGENTS.md`（已对齐） |
| **模块 AGENTS.md** | **模块基本信息 + 接口规范 + 业务开发过程**（浓缩，101 行） | **`agent.md`（本项目只有理念，0 落地）** |
| agent-core-dev SKILL | 按阶段组织的方法论（orient→design→implement→test→verify + 主题文件 17 个） | 本项目 `develop-workflow` SKILL（有，但粒度粗） |
| docs/ | 背景知识库（按需读） | 本项目 `project_develop_docs/`（有，但按 spec/design 契约组织，非"开发指南"） |

### 1.2 模块 AGENTS.md 的信息构成（agent-core-v2 实例分析）

| 节 | 内容 | 给 AI 什么 |
|----|------|-----------|
| **Scopes** | 4 层 LifecycleScope + workspace 域归属 + 谁持有哪个 registry | **模块世界观**：系统怎么组织状态 |
| **Units and contribution points** | DI kernel + 5 个贡献缝（config/tool/profile/wire/command）→ fold | **接口规范**：新增能力往哪挂（开闭原则的具体落点） |
| **Ledger and cascade** | 生命周期纪律（L0/L2） | **硬约束**：哪些机制是必须遵守的 |
| **Examples** | 可运行示例位置 | **怎么学**：去 mini-bench 跑 |
| **Comment conventions** | 头部注释规范 + 例子 | **代码风格**：AI 写代码时的格式约束 |
| **Telemetry / Persistence / Session index / Undo** | 领域专属硬规则（遥测事件注册、持久化分层、undo 模型） | **业务开发过程**：本模块特有的"必须这么做" |

**关键特征**：模块 AGENTS.md 是**浓缩的、当前事实的、面向 AI 执行的**——不写演进历史、不写为什么、不重复 docs，只给"当前模块长什么样 + 新增能力往哪挂 + 必须守的纪律"。101 行，AI 读一次就能上手。

### 1.3 与本项目机制的本质差异

| 维度 | kimi-code | 本项目 | 差距 |
|------|-----------|--------|------|
| 模块级 AI 指南 | 每个 package 一个 AGENTS.md（11 个） | **0 个**（理念有，落地无） | ❌ 缺 |
| 接口规范载体 | 模块 AGENTS.md（浓缩）+ docs/（按需） | 模块 README（153 行，面向外部）+ spec/design（契约） | 🟡 有但分散 |
| 业务开发过程 | agent-core-dev SKILL 17 个阶段/主题文件 | develop-workflow SKILL（1 个，通用） | 🟡 通用有，模块专属无 |
| 模块世界观 | AGENTS.md Scopes 节（状态怎么组织） | spec §Scope 原语（散在各模块 spec） | 🟡 有但藏在 spec |
| 硬约束程序化 | lint/typecheck/test 强制 | check 引擎（24 项） | ✅ 本项目更强 |

## 2. 本项目现状盘点（可复用的底座）

本项目已有但**分散**的 AI-native 资产：

1. **模块 README（21 个）**——但定位是"外部主体对模块的认知"（三种 md 本体论），**不是给开发 AI 的指南**。openhands-client README 153 行讲 API/依赖/审查，没有"新增一个工具往哪挂、改状态机必须守哪些纪律"
2. **模块 spec（21 个）**——含核心决策表 + Scope 原语 + 测试接缝，是**契约**不是**执行指南**（AI 开发时不会先读 spec 决策表，那是事后审查对照用的）
3. **`.agents/agents/*-reviewer.md`（12 个）**——审查专家的模块知识（spec 决策表 + 已知坑）固化在文件正文，**审查时**加载——这是本项目已有的"模块知识固化"先例，证明机制可行
4. **develop-workflow SKILL**——通用开发流程（spec→design→plan→review→verify），但不含模块专属规则
5. **check 引擎 24 项**——程序强制，比 kimi-code 的 lint 更强

**结论**：本项目不是"没有机制"，是**机制分散在 README/spec/reviewer 三处，缺一个"给开发 AI 的模块入口"把它们串起来**——这正是 kimi-code 模块 AGENTS.md 扮演的角色。

## 3. 可行性分析

### 3.1 可行性判定：高可行

| 依据 | 说明 |
|------|------|
| 理念已定 | 三种 md 本体论明确 `agent.md` = 内部主体自我认知，进模块先读——**只差落地** |
| 内容已有 | 模块世界观（spec Scope 原语）+ 接口规范（README + types.ts）+ 开发过程（SKILL + reviewer 已知坑）**分散存在，整合即可** |
| 先例已证 | `.agents/agents/*-reviewer.md` 已在做"模块知识固化"，机制验证过 |
| 成本可控 | 不是从零写，是**整合 + 浓缩**（每个模块一份 ≤60 行的 agent.md，从 spec/README/reviewer 提炼） |
| 项目规模适配 | 21 个模块，每个 ≤60 行 ≈ 1200 行总量，维护成本可接受 |

### 3.2 风险与对策

| 风险 | 对策 |
|------|------|
| **内容腐化**（agent.md 写旧了 → 误导 AI）——本项目反复踩"文档腐化"坑 | ① 只写**高稳定**内容（Scope 归属/接口/纪律），不写易变细节 ② 与 check 绑定：新增 `agent-md-freshness` 检查项，校验 agent.md 引用的符号/路径真实存在（复用 doc-reference-freshness 思路） |
| **与 README/spec 重复**（同一内容三处写） | 三种 md 本体论已分工：agent.md 写"开发视角"（怎么改），README 写"外部视角"（怎么用），spec 写"契约"（决策表）。agent.md **引用而非复制**（指向 spec 决策表 / README 审查节） |
| **膨胀**（模块 agent.md 越写越长） | 硬约束：≤60 行 / 热路径规则 ≤15 条（复用"坑记录分流"的防膨胀纪律） |
| **维护负担**（改代码要同步 agent.md） | 只在**接口/Scope/纪律变化**时更新（高稳定内容），实现细节不写——与 kimi-code 同策略（"code is the source of truth"） |

### 3.3 与 check 引擎的协同（本项目独有优势）

kimi-code 模块 AGENTS.md 的纪律靠 lint 程序化，本项目可以更进一步——**agent.md 的内容本身可机检**：

- `agent-md-structure`：每个 src/ 模块必须有 agent.md（对齐 module-structure 的 requireTypes/requireReadme）
- `agent-md-freshness`：agent.md 引用的符号/路径真实存在（防腐化）
- `agent-md-size`：≤60 行 + 热路径规则 ≤15 条（防膨胀）

这三项都是**确定性检查**（🔒 可进 check），不靠 AI 自觉——正是本项目"确定性工程 × Agent 混合驱动"的落地。

## 4. 落地方案（三阶段）

### 阶段 A：立标准（1 个 plan）
- 写 `agent.md` 模板（对齐三种 md 本体论 + kimi-code 浓缩风格）：节 = 模块世界观（Scope 归属表）→ 接口规范（贡献缝/新增能力往哪挂）→ 开发纪律（热路径 ≤15 条）→ 文档地图（指向 spec/README/SKILL）
- check 加 `agent-md-structure`（每个 src/ 模块必须有）+ `agent-md-size`（≤60 行）
- SKILL 更新：develop-workflow 加"进模块先读 agent.md"（对齐 kimi-code "follow the nearest AGENTS.md"）

### 阶段 B：试点（2-3 个模块）
- 选 openhands-client（最复杂，Scope 原语最丰富）+ openhands-serve + ocr
- 从 spec 决策表 + README + reviewer 已知坑提炼，写首份 agent.md
- 对抗式审查验证：AI 按 agent.md 开发是否少踩已知坑

### 阶段 C：铺开（21 个模块）
- 按模块复杂度排序，逐模块提炼
- `agent-md-freshness` 上线（防腐化闭环）

## 5. 结论

1. **本项目没有 kimi-code 式模块 agent.md 机制**——只有理念（三种 md 本体论）+ 分散的载体（README/spec/reviewer）
2. **可行且高价值**：内容已有、先例已证、成本可控；且本项目 check 引擎可把 agent.md 的"结构/新鲜度/大小"全部程序化，比 kimi-code 的纯文档约束更强
3. **本质是整合不是新建**：把已有的 spec 决策表 + README 接口 + reviewer 已知坑，浓缩成一份"进模块先读"的 AI 开发指南
4. **防腐化是关键**：agent.md 一旦写旧比没有更糟（误导 AI）——必须配套 check 新鲜度检查，这是本项目比 kimi-code 更该做对的地方

> 参考源：`D:/learn/agent/kimi-code/packages/agent-core-v2/AGENTS.md` + `.agents/skills/agent-core-dev/SKILL.md`（外部项目，路径为用户环境提供）
