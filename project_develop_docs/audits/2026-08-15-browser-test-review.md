# Review: plan 54 browser-test-cli（薄封装 self 审查）

> 创建日期: 2026-08-15 16:30
> 场景: plan 54 收尾对抗式审查（小任务 self 审查——薄封装，coder 已全链路验证 + 主 agent 8124 首用实测）。

## 审查范围

`built-in-cli/browser-test/`（8 文件）+ 注册改动（run-all.ts / check.config.json / 根 package.json）。

## 逐项核对

| 项 | 结论 | 证据 |
|----|------|------|
| help --json 契约 | ✅ | cli-contract check 过（`browser-test help --json` 被真跑验证） |
| 命令语义（open/read/assert） | ✅ | 8124 首用实测：open 返回 title；read 读状态徽章；assert 存在性/文本断言 + 退出码（命中 0 / 未命中 1） |
| self-test 真实链路 | ✅ | Node 壳 → venv python → playwright → headless Chrome → data: URL 断言 EXIT=0 |
| no-user-path | ✅ | venv 定位 = `BROWSER_TEST_PYTHON` env + 系统 python 回退 + 报错指引；代码无盘符硬编码（check no-user-path 过） |
| 错误码 ERR_BROWSER_* | ✅ | INVALID_PARAMS/SPAWN/NAVIGATE 实测触发（open --url 错参 → INVALID_PARAMS；无 env → SPAWN 带指引） |
| 确定性（不经 LLM） | ✅ | python 核心用 playwright API 直调（非 browser-use LLM Agent） |
| 零新 npm 依赖 | ✅ | node 侧仅 node: 内置；playwright 补装到 venv（python 侧，非 npm） |

## 发现的问题

1. **venv 回退弱**：无 `BROWSER_TEST_PYTHON` env 时回退系统 python（本机无 playwright）→ 首次运行必 `ERR_BROWSER_SPAWN`，需手动设 env。可接受（service 托管场景 env 注入），但 README 要写明调用方式（已写）
2. **assert 无等待参数**：SPA 异步渲染（WS 连接）需先 `open --wait` 才能断言到终态。首用暴露，后续按需加 `--wait` 到 assert
3. **headless WS 限制**：headless Chrome 下观测页 WS 连壳受时序影响（网络空闲不等 WS 握手）——用 `--wait` 缓解

## 结论

薄封装质量达标（契约/确定性/错误码/自测全过），8124 首用实证有效。2 个可用性改进（assert --wait / README 调用说明）登记待办，不阻塞合并。
