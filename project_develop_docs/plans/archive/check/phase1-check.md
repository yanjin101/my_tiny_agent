# Plan: 实现 project-check
> 创建日期: 2026-07-31 00:00
> 场景: 制定 project-check 模块实现计划

> 状态：已完成（2026-08-01）

## 变更范围

- 新增 `src/check/types.ts` — 核心类型定义
- 新增 `src/check/formats/text.ts` — 人类可读输出
- 新增 `src/check/formats/json.ts` — JSON 输出
- 新增 `src/check/checkers/root-directory.ts` — 根目录白名单检查
- 新增 `src/check/checkers/module-structure.ts` — src/{module}/ 结构检查
- 新增 `src/check/checkers/hooks-structure.ts` — hooks/{name}/hook.md 检查
- 新增 `src/check/checkers/tool-naming.ts` — 工具命名检查
- 新增 `src/check/runner.ts` — 检查调度器
- 新增 `src/check/index.ts` — public API 入口
- 新增 `bin/check.js` — CLI 入口
- 修改 `package.json` — 添加 `check` 脚本

不改动：
- 不修改 `agent.ts`、`llm.ts` 等核心运行时代码
- 不影响 `npm run dev` / `npm start` 的正常启动

## 分步执行

### Step 1: 先写 types.ts

- 文件：`src/check/types.ts`
- 改动：定义 Severity、Diagnostic、CheckResult、CheckSummary、Checker 接口、CheckConfig 选项
- 验证：TypeScript 编译无报错

### Step 2: 实现 format/text.ts

- 文件：`src/check/formats/text.ts`
- 改动：接收 `CheckResult[]` 输出彩色/纯文本的诊断信息
- 验证：跑一个 mock 调用看输出格式

### Step 3: 实现 format/json.ts

- 文件：`src/check/formats/json.ts`
- 改动：接收 `CheckResult[]` 输出 JSON
- 验证：`node -e "..."` 看 JSON 格式

### Step 4: 实现 root-directory checker

- 文件：`src/check/checkers/root-directory.ts`
- 改动：扫描根目录，对照白名单 Set，产出诊断
- 白名单列表：`tsconfig.json`、`package.json`、`package-lock.json`、`README.md`、`config.toml`、`AGENTS.md`、`env.d.ts`、`bin/`、`src/`、`cli/`、`hooks/`、`profiles/`、`test/`、`project_develop_docs/`、`user_data/`、`.gitignore`、`.mypi/`
- 已知目录标记为 directory 类型，已知文件标记为 file 类型。不在列表中的文件报 error，不在列表中的目录报 warning
- 验证：运行后检查输出

### Step 5: 实现 module-structure checker

- 文件：`src/check/checkers/module-structure.ts`
- 改动：扫描 `src/` 下的每个子目录，检查是否有 `types.ts`（error）、`README.md`（warning）
- 排除 `src/check/` 自身（正在构建）
- 验证：确认检查结果

### Step 6: 实现 hooks-structure checker

- 文件：`src/check/checkers/hooks-structure.ts`
- 改动：扫描 `hooks/` 下的每个子目录，检查是否有 `hook.md`
- 验证：确认检查结果

### Step 7: 实现 tool-naming checker

- 文件：`src/check/checkers/tool-naming.ts`
- 改动：遍历 `src/tools/` 下的 .ts 文件，提取工具名，匹配 `/^[a-z][a-z0-9_-]{0,63}$/`
- 排除 `registry.ts`、`types/`、`index.ts`、`helpers/`
- 验证：确认检查结果

### Step 8: 实现 runner.ts

- 文件：`src/check/runner.ts`
- 改动：维护 checker 列表，依次执行，汇总结果，支持 `--strict` 决定退出码
- 验证：运行一次看完整输出

### Step 9: 实现 index.ts + bin/check.js + package.json 脚本

- 文件：`src/check/index.ts` — 导出 runChecks 函数
- 文件：`bin/check.js` — CLI 入口，解析 `--strict` 和 `--json` 参数
- 文件：`package.json` — 添加 `"check": "node bin/check.js"` 脚本
- 验证：`npm run check` 和 `npm run check -- --json` 正常运行

### Step 10: 验证全部检查项

- 运行 `npm run check` 确认输出格式
- 运行 `npm run check -- --json` 确认 JSON 输出
- 绕过某个检查（如临时创建一个非法文件），确认诊断正确
