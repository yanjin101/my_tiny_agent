# Plan: 拆分 AGENTS.md 规范知识为项目级 skill

> 创建日期: 2026-07-31 23:30
> 场景: 实现 specs/skill-layer.md + designs/skill-layer.md

## 变更范围

新增：
```
.agents/skills/
├── develop-workflow/SKILL.md
├── cli-harness/SKILL.md
├── hooks/SKILL.md
└── agent-profiles/SKILL.md
```

修改：
- `AGENTS.md` — 移除按需知识节（CLI 标准、Hooks 系统、Agent Profile 路由、关于对话/选型长篇），保留地图 + 核心原则 + 硬规则
- 更新 AGENTS.md 项目结构树：加入 `.agents/skills/` 条目

不改动：
- 用户级 skill（`~/.agents/skills/check/`）
- 源码、check CLI、project_develop_docs 内容

## 分步执行

### Step 1: 创建 .agents/skills/ 目录
`mkdir -p .agents/skills/{develop-workflow,cli-harness,hooks,agent-profiles}`

### Step 2: 写 4 个 SKILL.md
每个包含：frontmatter（name + description + whenToUse）+ 精简可执行规则 + 完整文档指针。

- **cli-harness**：4 条合规要求 → 指针 `src/cli-harness/README.md`
- **hooks**：事件/门类型/Matcher → 指针 `src/hooks/README.md`
- **agent-profiles**：角色表 + 工作流选择 → 指针 `profiles/README.md`
- **develop-workflow**：方法论 + 流程 → 指针 `project_develop_docs/复利工程方法论.md` 和 `模块开发规范.md`

### Step 3: 修改 AGENTS.md
- 移除"CLI 标准"节（137-146 行）
- 移除"Hooks 系统"节（148-160 行）
- 移除"关于 Agent Profile 路由"节（119-135 行）
- 移除"关于对话"节中的长篇（113-117 行）
- 保留：核心原则、项目结构树、硬规则（工具选型/代码/验证）
- 项目结构树加 `.agents/skills/` 条目
- 在"硬规则"后加一行：需要 CLI/Hook/Profile/开发流程细节时，加载对应 skill

### Step 4: 验证
1. 4 个 skill 目录 + SKILL.md 存在，frontmatter 完整
2. `npm run check` 仍通过（doc-completeness 检查 project_develop_docs 不受影响；workflow-completeness 不检查 .agents/skills）
3. AGENTS.md 移除节后剩余内容自洽，无断链引用

## 验证命令
```bash
# 检查 4 个 skill 存在且 frontmatter 完整
ls .agents/skills/*/SKILL.md
# 项目检查不受影响
npm run check
```
