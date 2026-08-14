# Plan: 54-browser-test-cli — 前端验收 CLI（browser-use 封装）

> 创建日期: 2026-08-15 15:40
> 场景: 端到端复测暴露前端观测面（brain-dashboard 8124）不可程序化验证——红色 error 框/重复输出靠肉眼猜。用户拍板：拿原项目调研的 browser-use（107.6k★ 行业标准，已在 openhands-sdk venv 0.11.9）给本项目新增前端验收 CLI（DOM 断言确定性验收，落地「CDP DOM 断言」纪律）。**薄封装任务：不跑 spec→design→plan 三级门禁**（用户拍板——底座已装好，Node 壳 + 调 venv python 即可）。
> 状态：已完成（2026-08-15 收尾：8124 首用实证 + 审查/postmortem 落盘）
> 关联 spec: project_develop_docs/specs/modules/browser-test-cli.md（决策记录，不强制门禁）
> 关联 design: project_develop_docs/designs/browser-test-cli.md（终态参考，不强制门禁）
> Blocked by: 无——可立即开工

## 变更范围

- 新增/修改文件：
  - `built-in-cli/browser-test/`（独立包 @mypi/browser-test）：
    - `package.json`（scripts: self-test / test）
    - `bin/browser-test.js`（tsx spawn main.ts 全局包装器，照抄 window-facts/bin 形态）
    - `src/cli.ts`（Node 壳：参数解析 --flag/--json + help --json 契约 + spawn venv python + JSON 透传 + 退出码）
    - `src/types.ts`（BrowserTestCommand/OpenArgs/ReadArgs/AssertArgs/BrowserTestResult/错误码）
    - `python/browser_core.py`（browser-use 底层 playwright：headless Chrome → open/read/assert → stdout JSON）
    - `browser-test.test.ts`（Node 壳单测：mock python 输出——契约/参数/错误码）
    - `python/browser_core.test.py`（python 核心测试：data: URL 真 headless 断言）
    - `README.md`（三节：是什么/结构/API——照抄 window-facts 形态）
  - 主 agent 同步：AGENTS.md 结构树（built-in-cli 段加 browser-test）
- 不改动：
  - venv（browser-use 0.11.9 已装，**不新装依赖**）
  - src/ 模块（browser-test 独立于 agent 核心）
  - 现有 built-in-cli 工具

## 验收标准（必填，可验证）

- [x] `browser-test help --json` 契约合规（version/cli/description/commands/params——cli-contract check 过）
- [x] `browser-test open <url>` 打开页面返回标题（真实 URL 实测）
- [x] `browser-test read --selector <css>` 返回 DOM 文本（确定性，实测 8124）
- [x] `browser-test assert <selector> [--expect <text>]`：命中 → `{ok:true}` 退出码 0；未命中 → `{ok:false,found:false}` 退出码非 0（实测 8124：`#conn-status` 断言）
- [x] `browser-test self-test` 探活 JSON（spawn venv python + browser-use import + data: URL 断言）
- [x] 首用：观测页 8124 验收——assert `#conn-status` 期望"已连接"命中（验证工具真实有效）
- [x] npm test / npm run check --strict 全绿（含 cli-contract）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（薄封装决策记录保留——spec/design 已含拍板引用，无需再改）
- [x] 对抗式审查已执行（小任务：self 快速审查——browser-test 代码走查落 audits/ 简短结论）
- [x] postmortem 已落盘 audits/（简短：封装经验 + 8124 首用结论）
- [x] 文档三件套一致（spec/design/plan 措辞一致）
- [x] 模块 README 同步（built-in-cli/browser-test/README.md）
- [x] AGENTS.md 结构树 + 移植节奏同步（built-in-cli 段加 browser-test）

## 步骤

1. **委托 coder 封装**（Node 壳 + python 核心 + 测试）——prompt 含：读 spec/design（决策记录）+ 照抄 window-facts 包形态 + 只改代码不碰 .md + 验证命令重定向
2. **主 agent 同步文档**：AGENTS.md 结构树 + 实例文件更新
3. **verify**：npm test / check --strict / 8124 首用实测（assert #conn-status）
4. **对抗式审查 + postmortem**（简短）
