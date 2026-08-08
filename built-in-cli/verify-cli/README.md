# verify-cli — CLI Harness help --json 契约校验器

可移植 CLI 契约校验工具（零依赖，Node 直跑）。校验任何合规 CLI 的 `help --json` 是否满足本项目 cli-harness scanner 契约（`src/cli-harness/types.ts` 的 `CLIHelpResponse`）。

## 用法

```bash
node built-in-cli/verify-cli/verify-cli.mjs <executable> [args...]
# spawn: <executable> [args...] help --json → 断言契约
node built-in-cli/verify-cli/verify-cli.mjs tsx src/openhands-cli/main.ts   # 项目内示例
```

退出码：`0` 通过 / `1` 契约违规（输出违规点）/ `2` 用法错误。

## 校验的契约（CLIHelpResponse）

1. **顶层无 `ok()` 包裹**——`scanner.ts:32` 顶层 `JSON.parse(stdout) as CLIHelpResponse` 直接消费；输出 `{"status":"ok","data":{...}}` 会让 scanner 拿到空字段
2. `version` / `cli` / `description` / `base_dir` 均为非空字符串（scanner 消费 `base_dir`）
3. `commands` 为数组；每条含 `name` + `description`；`params`（可选）为对象，`properties` 键**不带 `--` 前缀**（JSON Schema 键名契约，与 `--json '{"k":"v"}'` 输入一致）

## 用途

- **verify 链**：`npm run verify` 的 `verify:cli` 步骤——进程级验证（spawn 真实 CLI 全链路），独立于单测
- **为什么需要**：单测可能固化错误实现（04-openhands-cli 三审 🔴-1：测试按 `ok()` 包裹断言，掩盖 scanner 消费落空）；进程级校验模拟 scanner 消费路径，契约错当场红
- **通用性**：任何 CLI Harness 合规 CLI 都能验（不限于 openhands-cli）；专属断言（命令数/required）留在模块单测

## 与 check 引擎的关系

check 引擎（`built-in-cli/check/`）做**静态**项目规范检查（文件/文档/结构）；verify-cli 做**运行时进程级** CLI 契约校验（spawn + 断言输出）。两者互补，verify-cli 不属于 check 检查项（需要执行 CLI，非静态）。
