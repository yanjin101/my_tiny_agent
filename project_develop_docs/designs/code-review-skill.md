# code-review Skill 层级设计

> 创建日期: 2026-08-01 00:05
> 场景: 实现 specs/code-review-skill.md，借鉴 kimi-code agent-core-review 子技能模式

## 目录结构

```
.agents/skills/code-review/
├── SKILL.md              ← 父容器（scope + 路由 + has-sub-skill: true）
├── slop/SKILL.md         ← 单一抽象层次审查 lens
└── test/SKILL.md         ← 测试编写与审查规则
```

## 关键设计决策

### 决策 1: 父容器 = 路由，不承载逻辑

参考 kimi-code agent-core-review 的父 SKILL.md：

```markdown
---
name: code-review
description: mypi 代码审查与测试规则。仅适用于 mypi 项目代码审查，不适用于其他项目。
has-sub-skill: true
---

# code-review

审查 mypi 代码时使用的审查 lens 集合。每个子技能自包含，按任务加载对应的那个。

## 子技能
- **slop/** — 单一抽象层次 + 分层错误处理审查（仅显式请求时用）
- **test/** — 测试编写与审查规则（写/改/审测试时用）

## Routing
- 审查代码结构/抽象层次 → slop（仅显式请求）
- 写/改/审测试 → test
```

### 决策 2: slop 子技能 — 传感器模式

核心思想（取自 kimi-code，适配 mypi）：

**Agent 是传感器，不是法官**。只报告：
1. **检测**（yes/no + file:line 证据）— 函数是否混层
2. **测量**（机械可数的原始计数）— 函数体行数、if/catch/continue 数量
3. **方向**（上移/下移）— 错误处理该推到上层还是下层
4. **豁免标记** — 命中了哪条豁免清单（小函数、职责单一等）

**不下结论**：严重度（🔴🟡💭）由下游确定性规则或人来判，不在 agent 层打标签。

SLAP 三原则：
1. 单一抽象层次 — 一个函数内的语句在同一概念层
2. 错误处理独立 — 函数要么做事要么处理错误，不混
3. 按层分工 — 底层懂格式/协议，中层懂业务，边缘懂外部世界

### 决策 3: test 子技能 — 契约测试 + CCCR

核心规则（可执行清单）：
- 一个 `it` 一个行为（名字含 "and" 就拆）
- 契约而非实现 — 断言可观察效果，不摸私有字段
- 只 stub 真正的外部边界（网络/时间用文档化旋钮，不用 fake timers）
- DAMP > DRY — 期望值用字面量，不用被测代码同一逻辑重算
- CCCR — Clarity / Completeness / Conciseness / Resilience
- write + review 双模式，同一套规则

### 决策 4: 与 codereview hook 的关系

`hooks/codereview/hook.md`（5 支柱）保留，作为 BeforeAudit 的触发机制。
`code-review` skill 提供更深层的专项 lens（slop、test），按需加载。
两者互补：hook 触发审查 → 审查时按任务加载对应子技能。

### 决策 5: 不塞入 develop-workflow

审查/测试范式是独立知识域。develop-workflow 管开发流程（spec→design→plan→verify），code-review 管审查与测试方法。塞一起会导致"写代码时被迫加载审查细节"。

## 验证方式

1. 三个 SKILL.md frontmatter 完整（name + description + whenToUse）
2. 父容器 has-sub-skill: true，子技能可被发现
3. slop 输出契约是"证据 + 方向"，无严重度标签
4. test 含 write/review 双模式说明
