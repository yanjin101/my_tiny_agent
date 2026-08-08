# code-review Skill 层级规格

> 创建日期: 2026-07-31 23:55
> 场景: 借鉴 kimi-code agent-core-review skill 的"父容器 + 独立子技能"模式，为 mypi 建立代码审查与测试的知识体系

## 业务场景

mypi 已有 `hooks/codereview/hook.md`（5 支柱审查框架），但审查和测试的知识散落在各处：
- codereview hook 只写了 5 支柱，没有"如何写出好测试"的可执行标准
- 没有"单一抽象层次（SLAP）"这类专项审查 lens
- 审查知识堆在一个 hook 文档里，无法按需加载不同 lens

kimi-code 的 `agent-core-review` 展示了正确的结构：**父容器只做 scope 声明和路由，每个审查 lens 是自包含的子技能**（slop/、test/），按任务类型加载对应的那个。

## 目标

建立 `code-review` 项目级 skill：父容器 + 独立子技能，每个子技能自包含、按需加载。

## 结构

```
.agents/skills/code-review/
├── SKILL.md              ← 父容器：scope 声明 + 路由 + has-sub-skill
├── slop/SKILL.md         ← 子技能：单一抽象层次 + 分层错误处理审查（传感器模式）
└── test/SKILL.md         ← 子技能：测试编写与审查（契约测试 + CCCR）
```

## 子技能分工

| 子技能 | 内容 | 触发场景 |
|--------|------|---------|
| `slop` | SLAP（Single Level of Abstraction）+ 分层错误处理审查。Agent 作为传感器，报告检测/测量/方向/豁免，不下严重度结论 | 用户显式要求"用单一抽象层次审视" |
| `test` | 测试契约规则（一个 it 一个行为、契约而非实现、只 stub 真正外部边界、DAMP、CCCR），write + review 双模式 | 写测试、改测试、审查测试时 |

## 关键设计

1. **父容器只路由** — 不塞审查逻辑，只声明 scope 和"哪个任务加载哪个子技能"
2. **子技能自包含** — slop 和 test 互不依赖，各自独立可用
3. **传感器模式** — 审查 agent 报告事实（file:line 证据 + 原始计数 + 移动方向 + 豁免标记），严重度分级交给下游
4. **不塞入 develop-workflow** — 审查/测试范式是独立知识域，不属于开发流程
5. **scope 声明** — 明确适用边界（如"仅适用于 mypi 代码"），防止误用

## 成功标准

- [x] `code-review/` 父容器 + `slop/`、`test/` 两个子技能
- [x] 每个子技能 frontmatter 完整（name + description + whenToUse）
- [x] 父容器声明 has-sub-skill 和 scope
- [x] slop 采用传感器模式（报事实，不报严重度）
- [x] test 覆盖契约测试 + CCCR，含 write/review 双模式
- [x] 不把子技能内容塞进 develop-workflow
