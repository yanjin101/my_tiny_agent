# 配置式规则引擎（rules）设计

> 创建日期: 2026-08-01 01:25
> 场景: mypi check 需要承载 project_develop_docs 客制化规则（目录 README/命名/TODO 等），grill-me 讨论后定案：借鉴 eve konsistent "通用规则类型 + 配置实例"模式，业务规则全部进配置，引擎零依赖自研

## 架构

```
src/checkers/rules.ts
├── RuleInstance        ← 规则实例（配置声明，config.checks.rules.items 的每一项）
├── checkDirReadme      ← dir-readme 规则实现
├── checkFileNaming     ← file-naming 规则实现
├── checkNoTodo         ← no-todo 规则实现
├── checkDocHeaderRule  ← doc-header 规则实现（复用 doc-completeness 的 checkDocHeader）
└── rulesChecker        ← 引擎：逐条按 type 分发
```

**模式**：通用规则类型（引擎内置）+ 规则实例（配置声明）——新增规则 = 加配置对象，不改引擎。业务逻辑全部在 `checks.rules.items`。

## 规则类型

| 类型 | 检查什么 | 诊断码 | 来源 |
|------|---------|--------|------|
| `dir-readme` | 目录必须有 README.md 入口 | `RULE_DIR_README_MISSING` / `RULE_DIR_NOT_FOUND` | 模块开发规范 7.2 |
| `file-naming` | 目录文件命名匹配正则（README.md 默认排除） | `RULE_FILE_NAMING_VIOLATION` / `RULE_PATTERN_INVALID` | research 命名规范 |
| `no-todo` | 文档无 TODO/FIXME 残留（缺省扫 docs 目录） | `RULE_TODO_RESIDUE` | 维护流程/文档质量检查 |
| `doc-header` | 文档头部（创建日期+场景），复用 doc-completeness 逻辑 | `DOC_MISSING_DATE` 等（同源） | README 通用规范 |

## 分离判据（配置层 vs 代码层）

eve 双层混合（konsistent 配置 + guard-invariants 代码）归纳为两个可操作问题：

1. **规则实例是不是数据？** 能否用 `{type + 参数}` 完整描述，且参数不含逻辑（正则/条件/分支）？
2. **规则是否被多目标复用？** 引擎实现一次，实例到处用？

两问皆"是" → 配置规则类型；任一"否" → 独立 checker。

mypi 布局：`rules`（配置层）管结构性文档/目录规则；module-boundaries / workflow-completeness / tree-consistency / doc-reference-freshness（代码层）管语义规则（内部有解析/比较逻辑）。

## 技术选型结论（zod / AST 不引入）

**zod 不引入**：check 硬约束是零第三方运行时依赖（可移植性）。JSON 配置校验用 TS 类型（编译期）+ 少量运行时防御（如 pattern 的 `new RegExp` 检查）足够，无"运行时校验复杂数据"需求。

**AST 不引入**：当前检查面是"文件系统 + 文档 + 命名 + import 正则"，不需要代码语法级分析。

| 维度 | eve（引入 AST 的原因） | mypi（不引入的原因） |
|------|----------------------|---------------------|
| 检查面 | 跨 8 个包的 public API 契约（"index.ts 必须导出 defineX"） | 文件系统 + 文档 + 命名 + import 正则 |
| 精度需求 | 语法级（export 完整性、import 别名）——正则做不到 | 路径级（谁 import 谁）——正则够 |
| AST 代价 | typescript 包（大依赖） | 违反零依赖约束 |

module-boundaries 当前用正则提取 import（`/(?:from\s+|import\s*\()\s*["']([^"']+)["']/g`），已知误报场景（注释里的 `from "tui"`、字符串里的 `import("x")`）——但 resolveModuleTarget 只认相对路径 + 已知模块名，mypi 模块 import 规范，实际误报概率低，当前精度够用。

**未来引入 AST 的条件**：出现"代码结构级契约"规则（export 完整性、动态 import 分析、AST 级依赖图）时，重新评估零依赖约束（如 typescript 作为独立子检查的依赖，不影响 check 主体）。

**低成本改进路径**（若 import 误报先咬人）：跳过注释行（`//` / `*` 开头的行），不必一步到 AST。

## 与 eve 的对比

| 维度 | eve konsistent | mypi rules |
|------|---------------|-----------|
| 规则类型 | haveType/haveFiles/export/importFrom/exportTypes/declareClasses（TS 代码结构） | dir-readme/file-naming/no-todo/doc-header（文档/目录结构） |
| 模板能力 | `{var:matches}` + `${var.toPascalCase()}` | 无（当前规则不需要） |
| 实现 | 外部 npm 包 + zod + AST 解析 | 自研引擎（零依赖） |
| 扩展规则类型 | 改外部包 | 改引擎（按 type 分发 + 新函数） |

未来如需模板能力（如"每个 public/ 下 index.ts 必须导出 defineX"），参照 konsistent 给引擎加路径插值支持。
