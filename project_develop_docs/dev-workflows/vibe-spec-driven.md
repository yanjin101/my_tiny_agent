# Vibe: 需求驱动

## 适用场景

新功能开发、不熟悉的技术领域、需要先搞清楚再动手。

| 适合 | 不适合 |
|------|--------|
| 新功能从零到一 | 紧急修复（走 vibe-quick-fix） |
| 需要调研竞品/技术选型 | 已有完整 spec（直接实现） |
| 开发团队不熟悉该领域 | |

## 编排顺序

```
researcher → spec-writer → implementer → verifier
  调研竞品   输出 spec.md   按 spec 实现   回归验证
```

## 执行步骤

### 1. researcher（调研）
- 阅读现有相关代码和文档
- 搜索外部资料（竞品分析、技术对比）
- 产出：调研报告 → `project_develop_docs/research/`
- 交接：调研报告作为 spec-writer 的输入

### 2. spec-writer（编写规范）
- 根据调研结果编写功能规范
- 产出：spec.md → `project_develop_docs/specs/`
- spec 必须包含：目标、输入/输出、边界条件、错误处理、示例
- 交接：spec.md 作为 implementer 的输入

### 3. implementer（实现）
- 按 spec 实现功能
- 以 implementer profile 执行（vibe-implement 流程）
- 自检清单逐项通过

### 4. code review（强制）
- 加载 `code-review` skill，审查 implementer 的新增/修改代码（5 支柱）
- 🔴 阻塞项必须修复后才可进入验证；🟡/💭 保留并在 Postmortem 记录

### 5. verifier（验证）
- 运行 `npm test` + `npm run typecheck`
- 产出：验证报告

### 6. 写 Postmortem
产出到 `project_develop_docs/audits/{日期}-postmortem-{任务slug}.md`：

```markdown
# Postmortem: {任务名}

> 时间：{日期}
> 工作流：vibe-spec-driven
> 角色链：researcher → spec-writer → implementer → verifier

## 产出物
- 调研报告：`research/{topic}.md`
- 功能规范：`specs/{feature}.md`
- 代码变更：{文件列表}
- 验证结果：{测试结果摘要}

## 各环节问题
### researcher 阶段
{调研遗漏、方向偏差}

### spec-writer 阶段
{规范不完整、边界遗漏}

### implementer 阶段
{实现偏差、文档遗忘}

### verifier 阶段
{测试覆盖不足}

## 改进措施
{各环节如何改进}
```

## 角色

| 角色 | 职责 | 产出 |
|------|------|------|
| researcher | 调研竞品/技术 | `research/<topic>.md` |
| spec-writer | 编写功能规范 | `specs/<feature>.md` |
| implementer | 实现 + 更新文档 | 代码 + 文档变更 |
| verifier | 回归验证 | 测试结果 |
