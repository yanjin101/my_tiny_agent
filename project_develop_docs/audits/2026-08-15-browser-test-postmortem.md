# Postmortem: plan 54 browser-test-cli（前端验收 CLI）

> 创建日期: 2026-08-15 16:35
> 场景: plan 54 收尾复盘。审查报告见 `2026-08-15-browser-test-review.md`（对偶）。

## 完成项

- browser-test CLI 全链路：Node 壳（help --json/参数/JSON 契约/退出码）+ venv python（playwright → headless Chrome → open/read/assert/self-test）
- 注册：run-all.ts / check.config.json cliContract / 根 package.json bin
- 8124 首用实证：确定性揭示壳 idle-watchdog 回收导致观测页 502（红色框根因）

## 过程经验

| 经验 | 分流去向 |
|------|---------|
| browser-use 0.11.9 依赖 cdp-use **非 playwright**（spec 原表述"自带 playwright"错误）→ 封装时补装 playwright 1.62.0 到 venv | 🔒 已回填 spec/design/实例文件表述 |
| venv python 定位必须 env 注入（BROWSER_TEST_PYTHON）——系统 python 回退无 playwright 必报 SPAWN | 📖 README 已写调用方式（设 env）；service 场景 env 注入 |
| 前端验收工具价值实证：DOM 断言确定性揭示 502/状态徽章——替代肉眼/OCR 猜 | 🔒 browser-test 工具本身 |
| 观测页 502 根因 = 壳被 idle-watchdog 空闲回收（非大脑 error） | 📖 记入本 postmortem + 用户已知悉 |

## 遗留（待办，不阻塞）

1. assert 命令无 `--wait`（SPA 异步渲染需先 open --wait）——后续按需加
2. 全局命令 `browser-test` 需 `npm link` 才进 PATH（cli-contract 走 node bin 不依赖）

## 结论

薄封装达成目标（前端渲染确定性验收落地），首用实证有效，遗留为可用性小改进。
