# eve 文档新鲜度检测器研究报告（guard-invariants Rule 31）
> 场景: 研究 eve 如何用代码守卫约束 AGENTS.md 等文档内容，防止文档引用过时命令/入口（对照 mypi 的 check 机制）

> 来源: 源码分析（D:/learn/agent/eve，scripts/guard-invariants.mjs）
> 调研日期: 2026-07-31
> 核心发现: eve 用 guard-invariants Rule 31 机械强制"文档引用新鲜度"——扫描 AGENTS.md/README/活跃目录，禁止引用已删除的 CLI 入口，命中即 CI 失败；配 baseline 机制（存量违规只减不增）
> 与 mypi 的相关性: 直接借鉴——mypi 的 doc-completeness/workflow-completeness 已覆盖格式与配套，缺 Rule 31 式"文档引用新鲜度"检查（AGENTS.md 引用的路径/命令被删除时 check 不拦）；baseline 理念可解决 mypi 历史 WARN

> 分析日期：2026-07-31
> 源码：`D:/learn/agent/eve/scripts/guard-invariants.mjs`（1178 行）
> 相关：`scripts/guard-invariants-baseline.json`、`.github/workflows/ci.yml`

## 1. 结论速览

eve 不约束 AGENTS.md 的"格式/书写风格"，而是用 **guard-invariants（机械不变量守卫）** 从外部**强制内容新鲜度**：Rule 31 扫描 AGENTS.md/README/活跃代码目录，**禁止任何对已删除 CLI 入口的引用**（`create-eve`/`eve setup`/`npm create eve`），命中即 CI 失败。配 baseline 机制（存量违规只减不增），保证文档与 CLI 现实一致。

## 2. guard-invariants 总览

**设计意图**（文件头部注释）：
> Mechanical enforcement of framework code invariants. Each guard prints an error message that explains *why* the invariant exists and how to fix the violation, so contributors can self-correct without needing a reviewer to re-explain the rule.

- 每条 guard 的错误消息必须包含**为什么** + **怎么修**，贡献者自我纠错
- 数字 rule ID（9/13/15/19/21/23/25/26/27/28/29/30/31/32/33/35/36）是稳定标识符
- 共 36 条规则，覆盖：代码结构（spread-ternary/双 cast/ALS 实例数）、域分层（rule 15 不得 import @workflow）、依赖白名单（rule 28）、文档（rule 31 新鲜度、rule 32 research frontmatter）、changeset（rule 29）、vendored 产物（rule 30）等

**同类参照**：rule 15（channels/harness 不得 import workflow 原语）与 rule 28（scaffold 层依赖白名单）≈ mypi 的 module-boundaries——eve 用 guard-invariants 集中管理，mypi 用 check CLI，理念一致。

## 3. Rule 31 新鲜度检测器详解

### 扫描范围（`guard-invariants.mjs:712-726`）

```js
const ACTIVE_CLI_REFERENCE_EXTENSIONS = /\.(?:[cm]?[jt]sx?|mdx?|json|ya?ml)$/;
const ACTIVE_CLI_REFERENCE_ROOTS = [
  "apps/", "docs/", "e2e/", "packages/eve/src/", "packages/eve/test/",
];
const ACTIVE_CLI_REFERENCE_ROOT_FILES = new Set(["AGENTS.md", "CONTRIBUTING.md", "README.md"]);
```

- **根文件**：AGENTS.md / CONTRIBUTING.md / README.md（无条件覆盖）
- **活跃目录**：apps/、docs/、e2e/、packages/eve/src/、packages/eve/test/（递归）
- **文件类型**：ts/tsx/jsx/mdx/md/json/yaml

### 黑名单（`guard-invariants.mjs:727-733`）

```js
const REMOVED_CLI_REFERENCES = [
  { pattern: /\b(?:npm|pnpm|yarn)\s+create\s+eve(?:@[^\s`"'<>]+)?\b/i, replacement: "`eve init <name>`" },
  { pattern: /\bcreate-eve\b/i,                                          replacement: "`eve init`" },
  { pattern: /\beve\s+setup\b/i,                                         replacement: "the dedicated current eve command" },
];
```

每个已删除的 CLI 入口 → **replacement 字段**（当前有效命令），错误消息直接给出修复方案。

### 错误消息（`guard-invariants.mjs:747-751`）

```
references a removed eve CLI entry point. Replace it with `eve init`.
Historical mentions belong only in changelogs or changesets.
```

关键设计：**"历史提及只允许出现在 changelogs 或 changesets"**——文档（面向当前）禁止提旧命令，变更记录（面向历史）允许。

### 实现（`guard-invariants.mjs:736-756`）

```
walkFiles(REPO_ROOT) → 逐文件
  → isActiveCliReferenceFile（扩展名 + 根文件/活跃目录过滤）
  → 逐行正则匹配 REMOVED_CLI_REFERENCES
  → 命中 → { rule: 31, file, line, message }
```

纯文本扫描，无 AST——因为是"文档/代码里的字符串引用"检查，正则足够。

## 4. Baseline 机制（存量只减不增）

`guard-invariants-baseline.json`（`guard-invariants.mjs:97-110`）：

> Baselines for rules with pre-existing violations live in `guard-invariants-baseline.json`. Counts and allowlists in that file **may only shrink** (as offenders are removed) — **they may never grow**.

- 有历史违规的规则：当前违规数写入 baseline
- **baseline 只减不增**——存量违规被容忍但记录，新违规立即报错
- 语义：允许"历史债"存在，但不允许继续累积（eve AGENTS.md 也说 "If the guard fails, fix the violation rather than editing the baseline — baselines may only shrink"）

## 5. CI 集成

`.github/workflows/ci.yml:42`：lint job 运行 `pnpm guard:invariants`（`package.json:23`）。文档腐化在 CI 层被拦，不依赖 reviewer 自觉。

## 6. 与 mypi 对照

| 维度 | eve | mypi | 差距 |
|------|-----|------|------|
| 文档头部元数据 | Rule 32（research frontmatter）+ docs:check | ✅ doc-completeness（创建日期+场景） | 已对齐 |
| 文档配套存在 | — | ✅ workflow-completeness（spec/design/plan） | mypi 占优 |
| **文档引用新鲜度** | ✅ **Rule 31**（AGENTS.md/README 不得引用已删除 CLI） | ❌ **无** | 🔴 mypi 缺 |
| 代码/文档结构约束 | guard-invariants（36 条，集中管理） | check CLI（7 项，结构化） | 理念一致 |
| 存量违规管理 | baseline 只减不增 | 无（mypi 的 2 个历史 WARN 靠文档标注"补录"） | mypi 可借鉴 |
| 错误消息可自修 | ✅ 每条含"为什么 + 怎么修" | ✅ 大部分含 docRef/说明 | 一致 |

## 7. 对 mypi 的启示

1. **文档引用新鲜度检查器**（Rule 31 的 mypi 版）：扫 AGENTS.md/README 中引用的相对路径与命令，验证存在性。mypi 已有 check 框架，加一个 checker 即可——如检查 AGENTS.md 引用的 `built-in-cli/check/default-config.json` 等路径真实存在。
2. **baseline 机制**：mypi 的 2 个历史时序 WARN（补录）目前靠文档标注，可引入"存量基线"概念——但 mypi 规模小，文档标注已够，非必需。
3. **错误消息含修复方案**：mypi 的 checker 已基本做到（hooks-structure 报"纯文档目录不是 hook，应移出为 skill"），保持这个风格。
