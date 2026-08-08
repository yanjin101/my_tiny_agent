# Vibe: 一键实现

## 适用场景

需求明确、方案清晰、不需要调研和设计的代码实现任务。

| 适合 | 不适合 |
|------|--------|
| 修复已知 bug | 不熟悉的技术领域 |
| 小范围功能修改 | 涉及架构变更 |
| 需求来自已有 spec/design | 需要调研竞品方案 |

## 编排顺序

```
implementer（单角色）
  写代码 → 更新文档 → 运行测试
```

## 执行步骤

1. **读现有代码** — 理解受影响的模块和上下文
2. **写代码** — 最小改动，遵循项目风格
3. **更新文档** — AGENTS.md、README、相关 spec/design
4. **代码审查** — 加载 `code-review` skill 审查本次新增/修改代码（5 支柱：正确性/安全性/可维护性/性能/测试）；🔴 阻塞项必须修复后继续，🟡/💭 保留并记录
5. **运行测试** — `npm test`
6. **自检** — 逐项过 implementer 的自检清单：
   - □ AGENTS.md 项目结构更新？
   - □ README.md 使用说明更新？
   - □ 相关 spec/design 保持一致？
   - □ 测试覆盖？
   - □ package.json 依赖声明？
7. **写 Postmortem** — 产出到 `project_develop_docs/audits/`：
   ```markdown
   # Postmortem: {任务名}

   > 时间：{日期}
   > 工作流：vibe-implement
   > 实施人：implementer

   ## 做了什么
   {简述变更范围}

   ## 自检结果
   | 检查项 | 结果 |
   |--------|------|
   | AGENTS.md 更新 | ✅/❌ |
   | README 更新 | ✅/❌ |
   | spec/design 一致 | ✅/❌ |
   | 测试覆盖 | ✅/❌ |
   | package.json 依赖 | ✅/❌ |

   ## 发现的问题
   {实施中暴露的问题、踩的坑}

   ## 改进措施
   {下次如何避免}
   ```
   文件名：`{日期}-postmortem-{任务slug}.md`

## 角色

| 角色 | 职责 |
|------|------|
| implementer | 实现、更新文档、运行测试 |
