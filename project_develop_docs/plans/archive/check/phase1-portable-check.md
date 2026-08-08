# Plan: 实现可移植 check CLI

> 创建日期: 2026-07-31 22:30
> 场景: 实现 specs/portable-check.md + designs/portable-check.md

## 变更范围

新增：
```
built-in-cli/check/
├── package.json
├── bin/check.js
├── README.md
├── default-config.json
└── src/
    ├── config.ts
    ├── types.ts
    ├── runner.ts
    ├── formats/{text,json}.ts
    └── checkers/{root-directory,module-structure,hooks-structure,tool-naming,doc-completeness,workflow-completeness}.ts
```

修改：
- `package.json` — `npm run check` 指向 `built-in-cli/check/bin/check.js`
- 删除 `src/check/`（迁移后）
- 删除 `bin/check.js`（根目录）

不改动：
- src/trace/、agent.ts、llm.ts

## 分步执行

### Step 1: 建骨架
创建 `built-in-cli/check/package.json`（`@mypi/check`，bin: check）、`bin/check.js`、`README.md`。

### Step 2: 复制 + 改造 config
把 `src/check/` 复制到 `built-in-cli/check/src/`，新增 `config.ts`：
- 定义 CheckConfig 类型
- 内置 default-config.json
- loadConfig(rootDir) → 找 check.config.json / .checkrc.json → 深合并

### Step 3: 改造 6 个 checker 为配置驱动
每个 checker 的 `check(rootDir)` 改为 `check(rootDir, config)`，硬编码值从 config 读：
- root-directory：allowedFiles/allowedDirs 从 config
- module-structure：source 目录从 config.dirs.source
- hooks-structure：hooks 目录从 config.dirs.hooks
- tool-naming：pattern 从 config
- doc-completeness：docs 目录从 config.dirs.docs
- workflow-completeness：dirs 从 config

### Step 4: 改造 runner + formats + bin
- runner.runChecks(options) 内部 loadConfig
- bin/check.js 解析 argv（--json/--strict/--root/--config）
- 支持 `help --json`

### Step 5: 更新 mypi package.json
`"check": "node built-in-cli/check/bin/check.js"`

### Step 6: 验证 mypi 行为不变
运行 `npm run check`，对比迁移前后输出一致（5 error 29 warning → 应一致或更少）。

### Step 7: 删 src/check/ + bin/check.js
迁移验证通过后删除旧目录。

### Step 8: 更新文档
- AGENTS.md 项目结构：src/check/ → built-in-cli/check/
- 更新相关 spec/design 引用

## 验证
- `npm run check` 在 mypi 输出正确
- `node built-in-cli/check/bin/check.js --root <其他目录>` 可独立运行
- `help --json` 输出命令列表
