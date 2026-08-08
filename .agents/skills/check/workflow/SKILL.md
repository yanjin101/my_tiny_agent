---
name: workflow
description: 开发工作流检查 — 每个代码模块是否有配套的 spec/design/plan 文档，且时序符合 spec → design → plan → implement。
type: prompt
whenToUse: 用户提到"检查开发流程"、"模块缺不缺 spec/design/plan"、"开发顺序对不对"、"是否符合工作流规范"时使用。
disable-model-invocation: false
argument-hint: "[--json] [--strict] [--root <path>]"
---

用户要求检查项目的**开发工作流规范**。

---

## 定位 CLI

```bash
# 项目内运行（相对路径，自包含）
npx tsx built-in-cli/check/bin/check.js
```

## 运行工作流检查

```bash
npx tsx built-in-cli/check/bin/check.js \
  --checks workflow-completeness \
  [--root <项目路径>] [--json] [--strict]
```

检查每个 `src/{module}/` 是否有配套文档：
- **spec**：`specs/{module}.md` 或 `specs/modules/{module}.md`
- **design**：`designs/{module}.md`
- **plan**：`plans/` 下文件名包含模块名的文件
- **时序**：spec ≤ design ≤ plan ≤ 代码（`src/{module}/README.md` 的创建时间）

## 输出解读

- `[WARN] src/xxx/ 缺少配套 spec/design/plan` → 模块开发缺文档
- `[WARN] src/xxx/ plan 时间早于 design 时间` → 时序颠倒，应 spec → design → plan → implement

这些是 warning 级别（不阻断），但代表开发流程欠规范，报告给用户。
