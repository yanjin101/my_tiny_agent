# Project-Check 设计文档
> 创建日期: 2026-07-31 00:00
> 场景: 设计 project-check 项目结构检查模块

> **已演进**：本设计对应早期 `src/check/` 版本。该模块已迁移为可移植 CLI（`built-in-cli/check/`），规则配置化。最新设计见 `designs/portable-check.md`，以下为历史设计记录。

## 架构（历史 — 已迁移至 built-in-cli/check/）

```
src/check/
├── types.ts              ← 核心类型定义（先于实现）
├── index.ts              ← public API（runChecks、格式输出）
├── runner.ts             ← 检查调度器（遍历各 checker，汇总结果）
├── checkers/
│   ├── root-directory.ts ← 检查 1: 根目录白名单
│   ├── module-structure.ts ← 检查 2/3: src/{module}/ 结构
│   ├── hooks-structure.ts  ← 检查 4: hooks/ 子目录
│   ├── tool-naming.ts    ← 检查 5: 工具命名
│   ├── doc-alignment.ts  ← 检查 7: 文档对齐
│   └── config-toml.ts    ← 检查 8: config.toml 格式
└── formats/
    ├── text.ts           ← 人类可读输出
    └── json.ts           ← JSON 输出（--json）
```

## 类型定义

```typescript
// 诊断严重度
type Severity = "error" | "warning" | "ok";

// 一条诊断信息
interface Diagnostic {
  code: string;         // 如 "ROOT_DIR_UNEXPECTED"
  severity: Severity;
  message: string;      // 人类可读描述
  sourcePath?: string;  // 关联的文件路径（可选）
  docRef?: string;      // 规范来源文档（如 "AGENTS.md"）
}

// 一个检查项的完整结果
interface CheckResult {
  name: string;          // 英文短名，如 "root-directory-whitelist"
  passed: boolean;
  diagnostics: Diagnostic[];
}

// 全部检查的汇总
interface CheckSummary {
  total: number;
  passed: number;
  warnings: number;
  errors: number;
}

// 每个 checker 的接口
interface Checker {
  name: string;
  check(rootDir: string): Promise<CheckResult>;
}
```

## 关键设计决策

### 决策 1: checker 独立注册，runner 统一调度

每个 checker 是一个独立文件，实现 `Checker` 接口。runner 遍历注册列表执行。新增检查只需新建文件 + 注册一行。

### 决策 2: 输出格式与检查逻辑分离

checker 只产出 `Diagnostic[]`。格式化由 `text.ts` / `json.ts` 负责。这样加新输出格式不改检查逻辑。

### 决策 3: --strict 控制退出码

默认模式即使有 error 也只输出，不影响进程退出（适合开发时使用）。`--strict` 模式在 error > 0 时 process.exit(1)（适合 CI / 提交前检查）。

### 决策 4: 根目录白名单完全枚举

参照 AGENTS.md "根目录白名单" 的定义，用一个 Set 穷举所有允许的顶层条目。未知目录产生 warning，未知文件产生 error。这比正则/启发式更精确——多一个少一个都知道。

### 决策 5: 文件名校验复用 eve 的正则模式

工具名规则直接引用 eve 的 `TOOL_SLUG_PATTERN`（`/^[a-z][a-z0-9_-]{0,63}$/`），这是跨框架验证的经验值。

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 只读检查项目结构 | 修复发现的问题 |
| 输出结构化的诊断信息 | 修改代码或文件 |
| 引用规范来源文档 | 校验文档内容的正确性 |

## 设计原则

- **一个 checker 只做一件事** — 不把根目录检查和其他检查混在一起
- **零第三方依赖** — 只使用 Node.js 内置的 `fs`, `path`
- **诊断可追溯** — 每条诊断都关联到规范来源（`docRef: "AGENTS.md"`）
