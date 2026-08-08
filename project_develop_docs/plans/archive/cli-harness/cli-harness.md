# CLI Harness 实施计划
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 plan（cli-harness 模块开发记录）

## 目标

实现 CLI Harness 标准与扫描器：`ToolCLI` 接口 + scanner，让外部合规 CLI 可被动态发现。

## 步骤（已实施）

1. `ToolCLI` 接口定义（help --json / --json 输入 / JSON 输出契约）
2. scanner 实现（发现合规 CLI）
3. 测试：`src/cli-harness/types.test.ts`
4. 落地实例：`built-in-cli/teach/`（教学子系统）、`built-in-cli/check/`（可移植规范检查）

## 验证

- `npm test` 覆盖 cli-harness 核心逻辑
- `built-in-cli/check/` 自身即标准实例（`--json/--strict/--root/--config`）
