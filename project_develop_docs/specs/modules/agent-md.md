# Spec: 模块 agent.md（模块 AI 开发指南——三种 md 本体论落地）

> 创建日期: 2026-08-10 09:40
> 场景: 研究 kimi-code 模块 AGENTS.md 机制（research/2026-08-10-0931-module-agent-native-dev.md）后判定高可行——本项目三种 md 本体论（AGENTS.md L28：README=外部认知 / agent.md=内部自我认知 / SKILL=方法论）**只有理念、0 落地**。本 spec 落地 agent.md：每个 src/ 模块一份"进模块先读"的 AI 开发指南（浓缩：模块世界观 + 接口规范 + 开发纪律 + 文档地图），并配套 check 程序化防腐化。

## 模块定位

**agent.md = 内部主体的自我认知**（对齐三种 md 本体论）——给**开发本模块的 AI** 看的浓缩指南，不是给外部用户看的（那是 README），不是给审查者看的（那是 spec 决策表 + reviewer）。进模块先读，读完能上手开发。

**与 kimi-code 模块 AGENTS.md 的差异**：本项目用 check 引擎把 agent.md 的**结构/新鲜度/大小**全部程序化（kimi-code 靠 lint，本项目更强）——确定性工程 × Agent 混合驱动。

## 功能范围

### 什么要做

1. **每个 src/ 模块一份 `agent.md`**（对齐 module-structure 的 requireTypes/requireReadme，加 requireAgentMd）
2. **agent.md 内容模板**（浓缩，≤60 行）：
   - **模块世界观**（Scope 归属表——状态怎么组织，从 spec 提炼）
   - **接口规范**（新增能力往哪挂——贡献缝/注册表/命令面，开闭原则具体落点）
   - **开发纪律**（热路径规则 ≤15 条——本模块特有的"必须这么做/不能那么做"）
   - **文档地图**（指向 spec/design/README/reviewer——引用而非复制）
3. **check 三项程序化**：
   - `agent-md-structure`：每个 src/ 模块必须有 agent.md（error）
   - `agent-md-size`：≤60 行 + 热路径规则 ≤15 条（error）
   - `agent-md-freshness`：agent.md 引用的符号/路径真实存在（error——防腐化核心）
4. **SKILL 更新**：develop-workflow 加"进模块先读 agent.md"（对齐 kimi-code "follow the nearest AGENTS.md"）

### 什么不做（Out of Scope）

- **不为 built-in-cli/ 建 agent.md**（可移植工具目录，README 已够；试点阶段只覆盖 src/ 模块）
- **不写演进历史/为什么**（那是 research/devlog；agent.md 只写当前事实）
- **不复制 spec 决策表全文**（引用；决策表是契约，agent.md 是执行指南）
- **不做 kimi-code 式 docs/ 知识库**（本项目 spec/design 已是契约，不新增第三套背景文档）
- **不强制一次性铺开 21 个模块**（试点 3 个 → 验证 → 铺开，防一次性大改）

## 约束

- **≤60 行硬上限**（浓缩；超长 = 内容没提炼，退回重写）——agent-md-size check 强制
- **热路径规则 ≤15 条**（复用"坑记录分流"防膨胀纪律，AGENTS.md L26）
- **引用而非复制**（模块世界观/接口规范指向 spec/README，不重复正文）
- **只写高稳定内容**（Scope 归属/接口/纪律；不写实现细节/易变符号）
- **与三种 md 本体论一致**（README=外部、agent.md=内部、SKILL=方法论，不混职责）
- **no-user-path**：不写盘符/主目录硬编码
- **doc-completeness**：头部创建日期 + 场景

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 落地形态 | 每个 src/ 模块一份 agent.md（独立文件，非并入 README） | 三种 md 本体论已分工（README=外部、agent.md=内部）；kimi-code 实证（模块 AGENTS.md 独立存在）；并入 README 会破坏"读者拆分" | §功能范围 |
| 程序化防腐化 | check 三项：structure/size/freshness | 本项目"文档腐化"坑反复踩（spec 不同步/checklist 走过场）——agent.md 写旧比没有更糟，必须程序强制；kimi-code 靠 lint 是纯文档约束，本项目 check 引擎更强 | §check 三项 |
| 试点先行 | 先 openhands-client/serve/ocr 三模块，验证后铺开 | 一次性 21 模块 = 大改 + 维护负担；试点验证模板/check 有效性再铺 | §Out of Scope |
| ≤60 行 | agent.md 硬上限 60 行 | 浓缩 = 价值（AI 读一次能上手）；超长 = 没提炼（退回重写）——对齐 kimi-code 101 行但本项目更紧 | §约束 |

## 测试接缝（Seam）

- **主接缝** = `built-in-cli/check/src/checkers/module-structure.ts`（requireAgentMd 分支）+ 新 checker `agent-md-rules.ts`（size/freshness）单测
- **集成**：试点模块 agent.md 写好后，`npm run check` 全绿（structure 通过 + size/freshness 无违规）
- 全量验收 = `npm run verify`

## 成功标准

- [ ] 每个 src/ 模块有 agent.md（试点 3 个先写，其余模块 check 前暂用"待补"占位或 skipModules 过渡）
- [ ] agent.md ≤60 行 + 热路径 ≤15 条（check 强制）
- [ ] agent.md 引用真实存在（check 强制）
- [ ] develop-workflow SKILL 有"进模块先读 agent.md"指引
- [ ] 试点模块（openhands-client/serve/ocr）agent.md 写完，AI 按它开发少踩已知坑（对抗式审查验证）
- [ ] `npm run verify` 全绿

## 待办/开放问题

- 试点验证后铺开 21 模块（阶段 C，另立 plan）
- built-in-cli/ 是否需要 agent.md（当前不做，README 已够）
- freshness 检查的具体实现（复用 doc-reference-freshness 的路径校验思路 vs 简化版符号 grep）——design 阶段定
