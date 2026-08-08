# Postmortem: 工具 CLI 规范最基础实现
> 场景: 复盘工具 CLI 规范最基础实现的实施过程

> 时间：2026-07-23
> 工作流：vibe-implement
> 实施人：implementer

## 做了什么

为所有工具增加统一的结构化输出契约，涵盖 CLI 规范三点中的两点（错误契约 + 框架强制）以及 description 初步规范化。

### 变更范围

- **`build/raw-text-loader.mjs`** — 新增 Node ESM load hook，支持 `*.md?raw` 编译时导入（参考 kimi-code 实现）
- **`build/register-raw-text-loader.mjs`** — 注册入口
- **`src/raw-modules.d.ts`** — TypeScript 类型声明
- **`bin/cli.js`** — 启动时注册 `?raw` loader
- **`package.json`** — test/dev 命令加 `--import`
- **`src/types.ts`** — 新增 `ToolOutput` 类型，`Tool.execute` 返回 `Promise<ToolOutput>`
- **`src/tools/tool-registry.ts`** — `execute()` 加 `coerceResult` 包装，throw 不泄漏
- **`src/tools/*.ts`** × 10 — 返回 `{ output, isError }` 而非裸字符串
- **`src/tools/*.md`** × 10 — 用法/参数/示例/错误说明文档
- **`src/agent.ts`** — 适配 `result.output`
- **`test/tools.test.ts`** — 适配新返回值，增加空输入/错误场景测试
- **`tsconfig.json`** — exclude harness 目录

## 自检结果

| 检查项 | 结果 |
|--------|------|
| AGENTS.md 更新 | ❌ 此次补 |
| README 更新 | ❌ 未涉及 |
| spec/design 一致 | ✅ `project_develop_docs/research/tool-cli-spec.md` 已更新 |
| 测试覆盖 | ✅ 52 测试全部通过，新增边界用例 |
| package.json 依赖 | ✅ 无新增依赖 |

## 发现的问题

1. `tsx` 不支持 `?raw` 原生导入，需自建 raw-text-loader（23 行）
2. 部分工具原有 catch 块返回 mock 数据（search.ts），违反 CLI 规范，已删除
3. `tools/harness/` 和 `cli-harness/` 是预存文件但被 tsc 纳入编译，需 exclude

## 改进措施

1. 工具接口变化后需同步跑全量测试，不能只测改的那个工具
2. 新增工具必须实现 `{ output, isError }` 契约，禁止 throw
