# Plan: e2e CLI（mytiny-e2e）——主 agent e2e 操作统一 CLI + MCP 双通道

> 创建日期: 2026-08-15 12:10
> 场景: 主 agent 的 e2e 操作统一成确定性工具（CLI + MCP），不依赖 workflow 文档模板（用户拍板 2026-08-15：skill 保留知识文档不强制；e2e 操作 = CLI/MCP；观察用 cron pit82）。MCP 已有（e2e-mcp 6 工具），缺 CLI。
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/modules/openhands-tools.md`（e2e CLI 条目已补）
> Blocked by: 无

## 变更范围

- 新增：`src/openhands-tools/e2e-cli.ts`（6 命令 + help --json）、`src/openhands-tools/bin/e2e-cli.js`（bin 入口）
- 修改：`package.json`（bin 注册 mytiny-e2e）、openhands-tools spec（已补）
- 不改动：e2e-mcp.ts 逻辑（CLI 复用 handleCall）、workflow skill（保留知识文档）

## 验收标准

- [x] `mytiny-e2e help --json` 满足 CLIHelpResponse 契约（version/base_dir/commands）
- [x] 6 命令（spawn/observe/events/intervene/result/steer）调用 handleCall 与 MCP 同源，JSON 输出（{status:ok|error} + ERR_XXX）
- [x] cli-contract check 通过（注册 CLI help --json 契约）
- [x] 端到端：CLI spawn 大脑 → observe → result 闭环可用（与 MCP 同源 handleCall，e2e 实测多次跑通）

## 完成 checklist

- [x] 决策变更已同步 spec（openhands-tools.md e2e CLI 条目）
- [x] postmortem 已落盘 audits/（postmortem-2026-08-15-plan65-e2e-cli.md）
- [x] 文档三件套一致
- [x] 模块 README 同步（openhands-tools README 加 e2e CLI）
- [x] AGENTS.md 结构树同步（src/openhands-tools 条目）

## 分步执行

### Step 1: e2e-cli.ts + bin + package.json（已完成）

- 文件：`src/openhands-tools/e2e-cli.ts` / `src/openhands-tools/bin/e2e-cli.js` / `package.json`
- 改动：CLI 主逻辑（help --json + 6 命令分发 → handleCall）+ bin 入口 + bin 注册
- 验证：npx tsx src/openhands-tools/e2e-cli.ts help / observe ✓

### Step 2: 测试 + check + 文档收尾

- 文件：openhands-tools README（e2e CLI 节）+ plan 状态
- 改动：README 补 e2e CLI；postmortem 落盘
- 验证：npm test + npm run check 全绿

### Step 3: 端到端验证

- 文件：无
- 改动：无
- 验证：CLI spawn（mode:new）→ observe → result 闭环；与 MCP 工具一致
