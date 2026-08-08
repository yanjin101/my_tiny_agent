# 规范知识 Skill 层级规格

> 创建日期: 2026-07-31 23:20
> 场景: 借鉴 kimi-code write-tui skill 模式，把 AGENTS.md 中"按需加载"的规范知识拆分为项目级 skill，AGENTS.md 只保留地图和硬约束

## 业务场景

当前 AGENTS.md 把两类知识混在一起：
1. **常驻知识** — 项目结构地图、核心原则、必须始终遵守的硬约束
2. **按需知识** — 写 CLI 时的 Harness 标准、写 hook 时的 Hook 系统、启动子 agent 时的 Profile 路由、开发流程规范

按需知识常驻在 AGENTS.md 里，每个会话都注入，消耗上下文 token；而它们只在特定场景才需要。

kimi-code 的 write-tui skill 展示了更优的组织：AGENTS.md 只放地图 + 硬约束（guard 强制），详细 how-to 放进 `.agents/skills/` 项目级 skill，模型在对应场景**自动加载**。

## 目标

把 mypi 的按需规范知识拆分为项目级 skill（`.agents/skills/`），AGENTS.md 瘦身为"地图 + 硬约束"，降低常驻上下文成本。

## 拆分方案

| Skill 名 | 承载内容 | 触发场景 | 来源 |
|----------|---------|---------|------|
| `develop-workflow` | 复利工程方法论 + 模块开发规范（spec→design→plan→verify 流程）+ CLI Harness 标准 | 开始开发新功能/修改代码前 | 复利工程方法论.md + 模块开发规范.md + AGENTS.md CLI 标准 |
| `hooks` | Hook 系统（事件、Check/Observe 门类型、Matcher） | 写/改 hook 时 | AGENTS.md Hooks 系统节 + src/hooks/README.md |
| `agent-profiles` | Agent Profile 路由（角色选择、Capability 模式、工作流） | 启动子 agent 时 | AGENTS.md Profile 路由节 + profiles/README.md |

**保留在 AGENTS.md 的（常驻）**：
- 核心原则（闭环验证先行、磨刀不误砍柴工、目录即信息、根目录白名单）
- 项目结构树（地图）
- 硬规则中的简短条款（types.ts 先写、避免硬编码、错误码、测试）

**从 AGENTS.md 移除的（按需）**：
- CLI 标准整节 → 由 `cli-harness` skill 承载
- Hooks 系统整节 → 由 `hooks` skill 承载
- Agent Profile 路由整节 → 由 `agent-profiles` skill 承载
- 关于对话/选型/开发流程的长篇规范 → 由 `develop-workflow` skill 承载

## Skill 内容组织原则

每个 skill：
1. **frontmatter**：name + description（含触发场景词）+ whenToUse
2. **正文**：精简版关键规范（可执行），不复制完整文档
3. **指向完整文档**：正文末尾链接到 `project_develop_docs/` 对应文档，需要细节时再读
4. **可执行检查**：如果规范有对应 `built-in-cli/check` 检查项，写清检查命令

## 成功标准

- [x] `.agents/skills/` 下创建 4 个项目级 skill，各自 frontmatter 完整（name + description）
- [x] AGENTS.md 移除按需知识节，保留地图 + 硬约束
- [x] 模型在对应场景能通过 description 自动发现并加载 skill
- [x] skill 正文精简（关键规则可执行），完整细节指向 project_develop_docs/
- [x] 原有硬约束不丢失（types.ts、错误码、测试等仍在 AGENTS.md 或对应 skill）
