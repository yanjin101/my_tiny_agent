# Vibe: 快速修复

## 适用场景

已知 bug、小范围修改、紧急修复——不需要调研和设计，直接修然后验证。

| 适合 | 不适合 |
|------|--------|
| 已知 bug 修复 | 需多方案对比（走 vibe-design-first） |
| 小范围代码调整 | 不熟悉该模块（先走 researcher 调研） |
| 紧急线上问题 | 涉及架构变更（走 vibe-design-first） |

## 编排顺序

```
implementer（定位修复） → verifier（验证修改）
```

## 执行步骤

### 1. implementer（定位 + 修复）
- 读受影响代码 → 定位根因
- 最小改动修复
- 更新相关文档
- 如果修复涉及架构变更 → 切换到 vibe-design-first

### 2. code review（强制）
- 加载 `code-review` skill，审查本次修改代码（5 支柱：正确性/安全性/可维护性/性能/测试）
- 🔴 阻塞项必须修复后才可进入验证；🟡/💭 保留并在 Postmortem 记录

### 3. verifier（验证）
- 运行 `npm test` + `npm run typecheck`
- 确认修复有效，旧功能不受影响

### 4. 写 Postmortem
产出到 `project_develop_docs/audits/{日期}-postmortem-{任务slug}.md`：

```markdown
# Postmortem: {任务名}

> 时间：{日期}
> 工作流：vibe-quick-fix
> 实施人：implementer → verifier

## 修复了什么
{问题根因 + 修复方式}

## 验证结果
- npm test: ✅/❌
- npm run typecheck: ✅/❌
- 回归确认: ✅/❌

## 发现的问题
{调试过程中暴露的代码质量问题、文档缺失等}

## 改进措施
{如何防止同类问题再次出现}
```

## 角色

| 角色 | 职责 |
|------|------|
| implementer | 定位 bug、修复、更新文档 |
| verifier | 回归验证 |
