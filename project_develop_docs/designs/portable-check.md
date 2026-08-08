# 可移植 check CLI 设计

> 创建日期: 2026-07-31 22:20
> 场景: 实现 specs/portable-check.md，把 src/check/ 迁移为 built-in-cli/check/ 可移植子系统

## 目录结构

```
built-in-cli/check/
├── package.json          ← 独立包（@mypi/check，bin: check）
├── bin/check.js          ← CLI 入口
├── README.md             ← 用法文档
├── default-config.json   ← 内置默认配置（mypi 现有规则）
└── src/
    ├── config.ts         ← 配置加载（默认 + 文件覆盖 + 深度合并）
    ├── types.ts          ← 核心类型（迁移自 src/check/types.ts）
    ├── runner.ts         ← 调度器（迁移，改为接收 config）
    ├── formats/
    │   ├── text.ts       ← 文本输出（迁移）
    │   └── json.ts       ← JSON 输出（迁移）
    └── checkers/
        ├── root-directory.ts       ← 从 config.checks.rootDirectory 读白名单
        ├── module-structure.ts     ← 从 config.dirs.source 读目录
        ├── hooks-structure.ts      ← 从 config.dirs.hooks 读目录
        ├── tool-naming.ts          ← 从 config.checks.toolNaming.pattern 读正则
        ├── doc-completeness.ts     ← 从 config.dirs.docs 读目录
        └── workflow-completeness.ts ← 从 config.dirs 读目录布局
```

## 核心设计决策

### 决策 1: 配置加载 — 默认配置 + 深合并

```typescript
interface CheckConfig {
  projectRoot: string;
  dirs: { source: string; docs: string; hooks: string; tools: string };
  checks: {
    rootDirectory: { enabled: boolean; allowedFiles: string[]; allowedDirs: string[] };
    moduleStructure: { enabled: boolean; requireTypes: boolean; requireReadme: boolean };
    hooksStructure: { enabled: boolean; requireHookMd: boolean };
    toolNaming: { enabled: boolean; pattern: string };
    docCompleteness: { enabled: boolean; requireScene: boolean; dateFormat: string };
    workflowCompleteness: { enabled: boolean; skipModules: string[]; checkOrder: boolean };
  };
}
```

加载顺序：
1. 读 `default-config.json`（内置）
2. 找配置文件：`check.config.json` 或 `.checkrc.json`（项目根）
3. 深合并：配置文件覆盖默认（每层逐字段合并，不整段替换）
4. 未配置的项保留默认值

### 决策 2: Checker 接口改为接收 config

```typescript
interface Checker {
  name: string;
  check(rootDir: string, config: CheckConfig): Promise<CheckResult>;
}
```

每个 checker 从 config 读取自己的规则，不再硬编码。

### 决策 3: 路径全部相对化

checker 内部不再写死 `join(rootDir, "project_develop_docs")`，而是：

```typescript
const docsDir = join(rootDir, config.dirs.docs);
const srcDir = join(rootDir, config.dirs.source);
```

### 决策 4: 默认配置 = 当前 mypi 规则

`default-config.json` 完整复刻当前 src/check/ 的硬编码值：

```json
{
  "dirs": { "source": "src", "docs": "project_develop_docs", "hooks": "hooks", "tools": "src/tools" },
  "checks": {
    "rootDirectory": {
      "allowedFiles": ["tsconfig.json", "package.json", "package-lock.json", "README.md", "config.toml", "AGENTS.md", "env.d.ts", ".gitignore"],
      "allowedDirs": ["bin", "src", "built-in-cli", "hooks", "profiles", "test", "project_develop_docs", "user_data", ".mypi", "node_modules", ".git", "coderead"]
    },
    ...
  }
}
```

### 决策 5: 迁移方式 — 复制 + 改造，不删旧模块直到验证

迁移分两步：
1. 先把 src/check/ 复制到 built-in-cli/check/src/，改造成配置驱动
2. mypi 的 `npm run check` 指向新 CLI，验证通过后再删 src/check/

这样避免中途不可用。

### 决策 6: CLI 入口遵循 Harness 标准

```
check help --json        → 命令列表 + schema
check --json             → JSON 输出
check --strict           → error>0 时 exit 1
check --root <path>      → 指定项目根
check --config <path>    → 指定配置文件
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 读取配置、调度检查、输出诊断 | 修改被检查项目 |
| 规则配置化 | 定义某项目的具体规则（那是配置文件的事） |
| 跨项目复用 | mypi 专属逻辑 |

## 迁移步骤

1. 建 built-in-cli/check/ 骨架（package.json, bin, README）
2. 复制 src/check/ → built-in-cli/check/src/
3. 写 config.ts（默认配置 + 深合并）
4. 改造 6 个 checker 为配置驱动
5. 改造 runner / formats / bin 接收 config
6. mypi package.json 的 check 脚本指向新 CLI
7. 验证 mypi 行为不变
8. 删 src/check/
9. 更新 AGENTS.md / 文档

## 演进记录：规范声明与引擎分离（2026-08-06）

> 场景: 决策 4（"默认配置 = 当前 mypi 规则"）把 mypi 规范与可移植引擎耦合在 `built-in-cli/check/` 内——规范是项目主体的声明，check 是执行引擎，两者归属不同主体，应分离。

### 变更

| 项 | 变更前 | 变更后 |
|----|--------|--------|
| mypi 规范声明（`check.config.json` + `terminology.md`） | `built-in-cli/check/` 内（引擎默认） | `project_develop_docs/specs/project/`（项目文档区，随 specs 契约管理） |
| 引擎内置默认（`default-config.json`） | mypi 完整规则（18 项全开） | 可移植精简默认（全 disabled + 完整结构占位，无配置时兜底） |
| `npm run check` | 裸跑引擎（吃引擎默认） | 显式 `--config project_develop_docs/specs/project/check.config.json` |

### 决策

- **规范归属项目主体**：mypi 的检查规则（dirs/moduleBoundaries/baseline/术语表）是项目自己的规范声明，放项目文档区，随 specs 契约被 `doc-completeness` 等检查约束。
- **引擎保持可移植**：`built-in-cli/check/` 只含执行器 + 可移植默认；任何项目用 `--config` 声明自己的规范（`check.config.json` / `.checkrc.json` 自动发现语义不变）。
- **加载模型不变**：`loadConfig` 仍是"引擎默认 → 深合并项目配置"——只是引擎默认从"mypi 规则"换成"可移植空默认"，代码零改动。
- **schema 引用**：原 `$schema: "./check-config.schema.json"` 指向不存在的文件，分离时一并移除（JSON 无校验器消费，仅提示用途）。

### 迁移操作

1. `git mv` 两文件到 `project_develop_docs/specs/project/`
2. 重写引擎 `default-config.json` 为可移植空默认
3. `package.json` check 脚本加 `--config` 指向
4. 同步更新引用路径（AGENTS.md / check README / check SKILL / computer-use README / specs 活跃文档）
5. 历史文档（research / plans/archive / audits）保留原路径引用（历史快照，不追改）
