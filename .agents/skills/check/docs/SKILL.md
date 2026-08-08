---
name: docs
description: 文档完整性检查 — 项目文档是否有创建日期(时间)+场景，格式是否符合 YYYY-MM-DD HH:MM。
type: prompt
whenToUse: 用户提到"检查文档完整性"、"文档缺不缺日期/场景"、"文档格式对不对"、"检查 spec/design/plan 是否规范"时使用。
disable-model-invocation: false
argument-hint: "[--json] [--strict] [--root <path>]"
---

用户要求检查项目的**文档完整性**。

---

## 定位 CLI

```bash
# 项目内运行（相对路径，自包含）
npx tsx built-in-cli/check/bin/check.js
```

## 运行文档检查

```bash
npx tsx built-in-cli/check/bin/check.js \
  --checks doc-completeness \
  [--root <项目路径>] [--json] [--strict]
```

检查 `project_develop_docs/`（或配置的 docs 目录）下的所有文档：
- 是否有 `> 创建日期:`（格式 `YYYY-MM-DD HH:MM`）——文件名含日期也可
- 是否有 `> 场景:`

## 输出解读

- `[ERROR] xxx.md 缺少创建日期` → 补 `> 创建日期: 2026-07-31 14:30`
- `[ERROR] xxx.md 创建日期格式错误` → 改为 `YYYY-MM-DD HH:MM`
- `[ERROR] xxx.md 缺少业务场景` → 补 `> 场景: 描述`

有 error 时报告并询问是否修复。
