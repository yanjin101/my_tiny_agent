# eve 框架规则机制研究报告（konsistent + guard-invariants 双层混合）

> 创建日期: 2026-08-01 01:21
> 场景: 设计 mypi check 的配置式规则引擎（rules）前，研究 eve 如何组织检查规则——配置驱动 vs 代码硬编码的分工与边界

> 来源: 源码分析（D:/learn/agent/eve：konsistent.json、scripts/guard-invariants.mjs、check-docs*.mjs、package.json）
> 调研日期: 2026-08-01
> 核心发现: eve 的检查规则分两层——结构性规则走配置（konsistent 外部包，"通用规则类型 + 配置实例"），语义规则走代码（guard-invariants 36 条硬编码 + baseline 棘轮）；分离判据是"参数化 × 复用度"而非"结构 vs 语义"标签
> 与 mypi 的相关性: mypi 的 `rules` 引擎（dir-readme/file-naming/no-todo/doc-header）即 konsistent 模式的零依赖自研实现；语义规则保留独立 checker（module-boundaries/workflow/tree/doc-ref）与 eve guard-invariants 对齐

---

## 1. 结论速览

eve 的检查体系是**双层混合**，不是单一模式：

| 层 | 机制 | 规则性质 | 加新规则成本 |
|----|------|---------|------------|
| 结构性规则 | `konsistent.json`（外部包 konsistent） | 配置驱动：通用规则类型 + 路径模板 + 配置实例 | **加 JSON 对象，零代码** |
| 语义规则 | `scripts/guard-invariants.mjs`（36 条） | 代码硬编码：规则函数 + 正则 + baseline 棘轮 | 改代码，baseline 兜底存量 |
| 文档检查 | `scripts/check-docs*.mjs` × 3 | 半配置（ROOTS 数组）半代码 | 改代码 |
| Eval | `defineEvalConfig` / `defineEval` | TS 代码声明 + 运行时断言 API | 写 TS 文件 |

## 2. konsistent — 配置式规则引擎

### 2.1 是什么

`konsistent` 是 eve 引入的外部 npm 包（`konsistent@1.0.0-beta.1`，peer 依赖 zod），零参数 CLI 运行，自动发现根目录 `konsistent.json`。CHANGELOG 记载："add konsistent with initial config to enforce structural conventions"。

### 2.2 配置结构（规则类型 + 实例）

```jsonc
{
  "$schema": "node_modules/konsistent/konsistent.schema.json",  // 规则类型由 JSON Schema 定义
  "version": "v1",
  "kebabToPascalMap": { "github": "GitHub", "junit": "JUnit" },  // 全局命名转换映射
  "conventions": [
    {
      "name": "package-directories",
      "paths": "packages/{packageName}",
      "must": { "haveType": "directory", "haveFiles": ["package.json", "CHANGELOG.md", "tsconfig.json", "src/index.ts"] }
    },
    {
      "name": "public-definitions",
      "paths": ["packages/eve/src/public/{conceptName:matches(^[a-z]+$)}s/index.ts", "!packages/eve/src/public/connections"],
      "must": [
        { "must": { "export": [{ "name": "define${conceptName.toPascalCase()}", "from": "#public/definitions/${conceptName.toCamelCase()}.js" }] } }
      ]
    }
  ]
}
```

### 2.3 规则类型清单（断言原语）

`haveType` / `haveFiles` / `export` / `exportTypes` / `import` / `importFrom` / `importTypes` / `exportFunctions` / `declareClasses`

### 2.4 模板能力

| 能力 | 语法 | 示例 |
|------|------|------|
| 路径变量插值 | `{var}` | `packages/{packageName}` |
| 变量正则约束 | `{var:matches(regex)}` | `{conceptName:matches(^[a-z]+$)}` |
| 路径排除 | `!` 前缀 | `!packages/eve/src/public/connections` |
| 值转换 | `${var.toPascalCase()}` 等 | `define${conceptName.toPascalCase()}` |

**新增一个 channel 不需要改任何规则——规则自动实例化**（`paths` 模板匹配到新目录即应用 `must`）。

### 2.5 技术基础：zod + AST 解析

- **zod**：TypeScript 运行时模式校验库。普通 TS 类型是编译期检查，zod 在运行时校验数据形状。konsistent 用它校验配置结构（konsistent.json）与断言结果，是"JSON Schema 的类型安全版本"。
- **AST 解析树**：抽象语法树——把源代码按语法解析成树形节点。`export`/`importFrom` 规则类型要检查"index.ts 必须 export 符号 X"——正则匹配 import 字符串会误报（注释/字符串/别名），必须解析 TS 源码的 AST 才能精确知道"这是真的 import 语句、从哪导入、导入什么"。这是 eve 把 import 分析做成规则类型时付出的成本（引入外部包 + zod + AST 解析）。

## 3. guard-invariants — 语义规则代码层

### 3.1 组织方式

每条规则一个 `checkRuleNN(posix, lines, state)` 函数 + 正则常量，文件头注释是"规则登记册"（稳定数字 ID + rationale + 修复指南："why the invariant exists and how to fix the violation"）。覆盖：代码结构（spread-ternary/双 cast/ALS 实例数）、域分层（Rule 15 不得 import @workflow）、依赖白名单（Rule 28）、文档新鲜度（Rule 31）、research frontmatter（Rule 32）、vendored 产物（Rule 30）等。

### 3.2 示例：Rule 15（域分层）——纯代码正则

```js
const WORKFLOW_IMPORT_RE = /from ["']@workflow\b/;
function checkRule15(posix, lines, violations) {
  if (!posix.startsWith("packages/eve/src/channel/") && !posix.startsWith("packages/eve/src/harness/")) return;
  lines.forEach((line, idx) => {
    if (WORKFLOW_IMPORT_RE.test(line)) violations.push({ rule: 15, file: posix, line: idx+1, message: "..." });
  });
}
```

### 3.3 baseline 棘轮（存量违规只减不增）

`guard-invariants-baseline.json` 存 per-file 违规计数 map + allowlist。`diffCounts(current, baseline)` **只报比 baseline 多的**。头部 `_description` 写契约："Lower a count by removing offenders, never raise it." 错误消息提示可操作路径（"The baseline may shrink, never grow. To lower the baseline after a cleanup, regenerate the baseline file."）。

这是标准 lint ratcheting：**存量违规入 baseline 可接受，只允许收敛不允许新增**——新规则可以立即全量生效，历史包袱不阻塞落地。

### 3.4 为什么能接受纯代码硬编码

1. 规模可控：36 条规则单文件 1178 行，规则 ID 稳定集中管理
2. baseline 棘轮：存量违规不阻塞新规则
3. CI 集成：`pnpm guard:invariants` / `docs:check` / `konsistent` 全在 CI 跑，退出码非 0 阻断
4. 自纠正错误消息：每条违规带"为什么 + 怎么修"

## 4. 分离判据：参数化 × 复用度

eve 的分层实践可以归纳为**两个可操作问题**（而非"结构 vs 语义"的模糊标签）：

1. **规则实例是不是数据？** 能否用 `{type + 参数}` 完整描述，且参数不含逻辑（正则/条件/分支）？
2. **规则是否被多目标复用？** 引擎实现一次，实例到处用？

两问皆"是" → 配置规则类型；任一"否" → 代码 checker。

边界反例：konsistent 也包含 `import`/`importFrom` 规则类型（需 AST 解析）——eve 为此引入外部包 + zod + AST 解析，因为 import 检查被所有 public barrel 复用。**代价是引擎变重**——"一切配置化"不是目标，一次性/单点语义规则留在代码层更划算。

## 5. 对 mypi 的启示

1. **规则引擎零依赖自研可行**：mypi 的 `rules` 引擎（dir-readme/file-naming/no-todo/doc-header）即 konsistent 模式的最小实现，4 个规则类型均为"纯数据实例 + 通用遍历"，无需 zod/AST——当前规则不需要模板插值能力
2. **语义规则保留独立 checker**：module-boundaries/workflow-completeness/tree-consistency/doc-reference-freshness 内部有解析/比较逻辑，与 eve guard-invariants 对齐，不塞进 rules 引擎
3. **R5（plan 状态一致性）归属**：需解析 markdown 状态行 + 引用路径 → 逻辑重、低复用 → 按判据做独立 checker（或扩展 doc-reference-freshness 的 files 覆盖 plans），不硬塞成规则类型
4. **未来如需模板能力**（如"每个 public/ 下 index.ts 必须导出 defineX"），参照 konsistent 的 `{var:matches}` + `${var.toPascalCase()}` 给 rules 引擎加插值支持
5. **baseline 棘轮已就位**：mypi check 的 baseline 机制与 eve 同源（只减不增），新规则落地不必担心存量违规阻塞
