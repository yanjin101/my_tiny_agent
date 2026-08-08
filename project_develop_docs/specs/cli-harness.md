# CLI Harness 规格
> 创建日期: 2026-07-22 00:00
> 场景: 补配套 spec（入口文档，详细设计见 designs/cli-harness.md）
> 说明: 本模块设计先行（design 于 2026-07-23 建立），spec 为补齐规范于 2026-07-31 补录；创建日期记为规格确立时间（早于 design），符合 spec→design→plan 时序

## 业务场景

mypi 的工具系统需要支持外部 CLI 作为扩展工具。问题是每个 CLI 的接口格式不同，不能统一调用。CLI Harness 定义标准：合规的 CLI 可以通过 `help --json` 暴露命令与参数 Schema，子命令支持 `--json` 输入、输出 JSON——任何合规 CLI 都能被 mypi 动态发现和调用。

## 核心标准

1. `help --json` → 命令列表 + 参数 Schema
2. 子命令支持 `--json` 参数输入
3. stdout 输出 JSON（`{"status":"ok","data":...}` / `{"status":"error","code":"ERR_...","message":"..."}`）
4. 自测试命令输出 JSON，供 Agent 自动解析
5. 错误码 `ERR_XXX`

## 实现

- `src/cli-harness/` — ToolCLI 接口 + scanner
- 实例：`built-in-cli/teach/`、`built-in-cli/check/`（均为独立包，遵守标准）

## 详细文档

- 设计：`designs/cli-harness.md`
- 规范（可移植）：`.agents/skills/develop-workflow/cli-harness-spec.md`
