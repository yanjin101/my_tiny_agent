# Vibe: 设计先行

## 适用场景

涉及架构变更、有多个候选方案需要 trade-off 分析的任务。

| 适合 | 不适合 |
|------|--------|
| 新增模块、重构 | 小范围修改（走 vibe-implement） |
| 需要对比多个架构方案 | 已有现成设计文档 |
| 接口设计影响多个模块 | 紧急修复（走 vibe-quick-fix） |

## 编排顺序

```
researcher → designer → implementer → verifier
  调研       输出 design   按 design 实现   回归验证
```

## 执行步骤

### 1. researcher（调研）
- 阅读当前架构和相关代码
- 搜索外部参考
- 产出：调研报告 → `project_develop_docs/research/`
- 交接：调研报告作为 designer 的输入

### 2. designer（设计）
- 评估至少 2 个架构方案，含 trade-off 分析
- 产出：design.md → `project_develop_docs/designs/`
- design 必须包含：背景、方案对比、选定方案、模块接口、依赖关系、边界处理
- 交接：design.md 作为 implementer 的输入

### 3. implementer（实现）
- 按 design 实现
- 实现过程中发现设计缺陷 → 回到 designer 修订 design
- 以 implementer profile 执行（vibe-implement 流程）

### 4. code review（强制）
- 加载 `code-review` skill，审查 implementer 的新增/修改代码（5 支柱）
- 🔴 阻塞项必须修复后才可进入验证；🟡/💭 保留并在 Postmortem 记录

### 5. verifier（验证）
- 运行 `npm test` + `npm run typecheck`
- 确认实现与 design 一致

### 6. 写 Postmortem
产出到 `project_develop_docs/audits/{日期}-postmortem-{任务slug}.md`：

```markdown
# Postmortem: {任务名}

> 时间：{日期}
> 工作流：vibe-design-first
> 角色链：researcher → designer → implementer → verifier

## 产出物
- 调研报告：`research/{topic}.md`
- 设计方案：`designs/{module}.md`
- 代码变更：{文件列表}
- 验证结果：{测试结果摘要}

## 各环节问题
### researcher 阶段
{调研遗漏}

### designer 阶段
{方案对比遗漏、trade-off 未记录}

### implementer 阶段
{设计落地偏差、回头修订 design 次数}

### verifier 阶段
{实现与 design 的偏差项}

## 改进措施
```

## 与 vibe-spec-driven 的区别

| | vibe-spec-driven | vibe-design-first |
|---|---|---|
| 中间角色 | spec-writer（写规范） | designer（写设计方案） |
| 侧重 | 功能定义（WHAT） | 架构方案（HOW） |
| 有 spec 时 | 复用或修订 | 可跳过 researcher/designer，直接跳到 implementer |

## 角色

| 角色 | 职责 | 产出 |
|------|------|------|
| researcher | 调研架构参考 | `research/<topic>.md` |
| designer | 架构设计 + 方案对比 | `designs/<module>.md` |
| implementer | 按设计实现 | 代码 + 文档变更 |
| verifier | 回归验证 | 测试结果 |
