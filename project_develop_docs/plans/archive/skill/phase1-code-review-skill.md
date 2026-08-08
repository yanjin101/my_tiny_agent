# Plan: 实现 code-review skill 层级

> 创建日期: 2026-08-01 00:10
> 场景: 实现 specs/code-review-skill.md + designs/code-review-skill.md

## 变更范围

新增：
```
.agents/skills/code-review/
├── SKILL.md              ← 父容器
├── slop/SKILL.md         ← SLAP 审查 lens
└── test/SKILL.md         ← 测试规则
```

修改：
- `AGENTS.md` — 项目结构树 `.agents/skills/` 加 code-review 条目
- `hooks/codereview/hook.md` — 加一行指向 code-review skill（可选）

不改动：
- 其他 skill、源码、check CLI

## 分步执行

### Step 1: 创建目录
`mkdir -p .agents/skills/code-review/{slop,test}`

### Step 2: 写父容器 SKILL.md
scope 声明（仅适用于 mypi 代码审查）+ 子技能列表 + Routing + has-sub-skill: true

### Step 3: 写 slop/SKILL.md
- frontmatter：仅显式请求才用
- SLAP 三原则 + 分层错误处理
- 传感器模式：检测/测量/方向/豁免 四类输出
- 报告格式（file:line 证据 + 原始计数 + 方向，无严重度）
- 豁免清单

### Step 4: 写 test/SKILL.md
- frontmatter：写/改/审测试时用
- 契约测试规则（一个 it 一个行为、契约而非实现、只 stub 外部边界、DAMP、CCCR）
- write + review 双模式
- review 检查清单（6 项）

### Step 5: 更新 AGENTS.md
项目结构树 `.agents/skills/` 加 code-review

### Step 6: 更新 codereview hook
hook.md 末尾加：深层审查 lens 见 code-review skill（slop/test）

### Step 7: 验证
1. 三个 SKILL.md frontmatter 完整
2. 父容器 has-sub-skill: true，子技能可被发现
3. slop 输出契约无严重度标签
4. npm run check 不受影响
