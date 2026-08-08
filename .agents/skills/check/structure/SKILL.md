---
name: structure
description: 结构类项目规范检查 — 根目录白名单、模块结构（types.ts/README.md）、hooks 结构、工具命名。
type: prompt
whenToUse: 用户提到"检查项目结构"、"根目录是否符合规范"、"模块缺不缺 types.ts/README.md"、"工具命名是否规范"时使用。
disable-model-invocation: false
argument-hint: "[--json] [--strict] [--root <path>]"
---

用户要求检查项目的**结构规范**。

---

## 定位 CLI

```bash
# 项目内运行（相对路径，自包含）
npx tsx built-in-cli/check/bin/check.js
```

## 运行结构检查

```bash
npx tsx built-in-cli/check/bin/check.js \
  --checks root-directory-whitelist,module-structure,hooks-structure,tool-naming \
  [--root <项目路径>] [--json] [--strict]
```

等价于父 check 的"结构类"检查：根目录白名单、src/{module}/ 结构、hooks/{name}/hook.md、工具命名。

## 输出解读

- `[ERROR] 根目录下存在意外的文件` → 白名单违规，先报告
- `[ERROR] src/xxx/ 缺少 types.ts` → 模块结构缺失
- `[OK] tool-naming — 通过` → 工具命名合规

有 error 时报告并询问是否修复；`--json` 用于精确解析。
