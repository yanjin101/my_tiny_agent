# 规范知识 Skill 层级设计

> 创建日期: 2026-07-31 23:25
> 场景: 实现 specs/skill-layer.md，把 AGENTS.md 按需知识拆为项目级 skill

## 目录结构

```
.agents/skills/
├── develop-workflow/
│   └── SKILL.md              ← 开发流程规范（复利方法论 + 模块开发规范）
├── cli-harness/
│   └── SKILL.md              ← CLI 扩展标准
├── hooks/
│   └── SKILL.md              ← Hook 系统
└── agent-profiles/
    └── SKILL.md              ← Agent Profile 路由
```

每个 skill 是**目录形式**（`<name>/SKILL.md`），符合 kimi-code scanner 的推荐格式。

## 关键设计决策

### 决策 1: AGENTS.md 保留 vs 移除的边界

**保留（常驻，必须始终生效）**：
- 核心原则 4 条（闭环验证、磨刀不误砍柴工、目录即信息、根目录白名单）
- 项目结构树
- 硬规则简短条款：types.ts 先写、避免硬编码、错误码 ERR_XXX、测试必写

**移除（按需，由 skill 承载）**：
- Hooks 系统整节 → hooks skill
- Agent Profile 路由整节 → agent-profiles skill
- CLI Harness 标准 → develop-workflow skill（作为开发规范一条）
- 关于对话（grill-me、读文档）→ develop-workflow skill
- 工具选型长篇 → develop-workflow skill

**判定标准**：内容是否"每次开发都需要"？是 → 留在 AGENTS.md；只在你做特定类型工作才需要 → 拆成 skill。

### 决策 2: Skill 正文 = 精简可执行规则 + 文档指针

不复制完整文档（否则两处维护），而是：

```markdown
---
name: cli-harness
description: ...
---

# CLI Harness 标准

合规的 CLI 必须：
1. `help --json` → 输出命令列表和参数 Schema
2. 子命令支持 `--json` 参数输入
3. stdout 输出 JSON
4. 自测试命令输出 JSON

## 完整标准
详见 `src/cli-harness/README.md`
```

规则本身精简到可执行，需要细节（完整示例、边界情况）时再读源文档。

### 决策 3: 触发描述（description）写触发场景词

参考 kimi-code write-tui 的 description 写法——把触发场景写清楚，模型才能自动匹配：

```
cli-harness:    写/改 CLI、工具、命令时使用
hooks:          写/改 hook、hook.md、Hook 事件时使用
agent-profiles: 启动子 agent、选角色、跨角色任务时使用
develop-workflow: 开始开发、写 spec/design/plan、选工作流时使用
```

### 决策 4: skill 与 check 的关系

check skill 是**执行类**（调用 CLI 验证），规范知识 skill 是**指导类**（告诉 agent 怎么写）：
- 写代码前 → 加载 develop-workflow（知道流程）
- 写完代码 → 运行 check（验证合规）
- 写 CLI 时 → 加载 cli-harness（知道标准）
- check 里有 cli-harness 相关检查项（tool-naming 等）

## 内容映射

| AGENTS.md 现有节 | 拆分去向 | 关键内容 |
|---|---|---|
| Hooks 系统 | hooks/SKILL.md | 事件/门类型/Matcher + README 指针 |
| Agent Profile 路由 | agent-profiles/SKILL.md | 角色表 + 工作流选择 + README 指针 |
| CLI 标准 | develop-workflow/SKILL.md | 4 条合规要求 + README 指针 |
| 关于对话/选型 | develop-workflow/SKILL.md | grill-me、读文档、选型三方案 + 方法论指针 |
| 核心原则 | **留在 AGENTS.md** | 4 条 |
| 项目结构树 | **留在 AGENTS.md** | 地图 |
| 硬规则 | **留在 AGENTS.md** | types.ts/硬编码/错误码/测试 |
| TMA1 块 | **留在 AGENTS.md** | 外部注入，不动 |

## 验证方式

1. 运行 kimi-code 的 skill scanner 逻辑验证 4 个 skill 可被发现
2. AGENTS.md 移除按需节后，确认剩余内容仍完整覆盖常驻约束
3. 检查是否有遗漏的交叉引用（AGENTS.md 里指向已删除节的链接要更新）
