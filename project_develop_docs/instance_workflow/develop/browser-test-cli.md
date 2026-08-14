# 实例：browser-test-cli（前端验收 CLI）

> 创建日期: 2026-08-15 15:25
> 场景: 前端观测面（8124）不可程序化验证——薄封装 browser-use（已装 venv）为 DOM 断言 CLI；任务级执行依据（`develop` workflow 实例）——plan ticket 管项目级状态，本文件管任务级聚焦。

## 当前阶段与状态

- **阶段**：Orient（实例化完成）→ 下一步 Design（spec/design/plan）
- **plan ticket**：54-browser-test-cli（待认领）

## 任务目标

给本项目新增**前端验收 CLI**（`built-in-cli/browser-test/`）：打开 URL → DOM 读取/断言 → JSON 输出，确定性验收前端渲染（落地 AGENTS.md「用户观测面渲染验收用 CDP DOM 断言」纪律）。

## 已拍板决策（本对话用户确认）

1. **定位**：前端验收工具（open/read/assert DOM 断言为主），非通用浏览器操作工具（用户 AskUserQuestion 选「前端验收工具（推荐）」）
2. **首用场景**：观测页 8124 验收——用 CLI 打开观测页 → DOM 断言红色框来源 + 验证重复输出修复（用户选「观测页 8124 验收（推荐）」）
3. **底座**：browser-use 0.11.9（原项目 research 调研的行业事实标准 107.6k★，OpenHands 即包装它）——**已装在 openhands-sdk venv**（`BROWSER_TEST_PYTHON` env 指向含 browser-use 的 python，本机 = openhands-sdk venv；browser_use 0.11.9 实测 import 成功），零安装；**playwright 1.62.0 补装**（browser-use 0.11.9 实际依赖 cdp-use 非 playwright，2026-08-15 封装时补装）
4. **形态**：Node 壳 + spawn venv python（browser-use 核心）——照抄原项目 computer-use-verify 双层结构（`built-in-cli/computer-use/bin/verify.js` + `python/ocr_check.py` 参考源 = MYPI_REF）
5. **CLI Harness 标准**（4 硬规则）：help --json / --json 参数 / stdout JSON / 自测 JSON

## 关键约束（防踩坑）

- **no-user-path 硬规则**：venv python 路径**禁止硬编码**盘符——env 注入（如 `BROWSER_TEST_PYTHON`）+ 平台自适应回退，参考 service-manager `SERVICE_AGENT_SERVER_PY` 模式
- **CLI Harness**：`help --json` 契约（version/cli/description/commands/params）必须满足 CLIHelpResponse（check cli-contract 强制）
- **确定性工程**：`assert` 用 DOM 确定性断言（存在性/textContent 匹配），不做 OCR 猜；语义理解归调用方 LLM
- 错误码 `ERR_BROWSER_*` 前缀
- 不加新 npm 依赖（browser-use 走 venv python，Node 侧零依赖）

## 验收要点

- [ ] `browser-test help --json` 契约合规（cli-contract check 过）
- [ ] `browser-test open <url>` 打开页面成功（可带等待）
- [ ] `browser-test read [selector]` 返回 DOM 文本快照（确定性）
- [ ] `browser-test assert <selector> <expect>` 存在性/文本断言（确定性，退出码 + JSON）
- [ ] 观测页 8124 首用：DOM 断言能定位红色框元素（验证工具有效）
- [ ] npm test / check --strict / verify 全绿

## 待确认项

- 命令集是否要加 `screenshot`（截图导出，browser-use 原生支持）——spec 讨论
- Python 核心用什么浏览器配置（headless / 复用用户 Chrome）——headless 默认

## 坑记录（本任务过程发现，落盘 devlogs）

- （空——发现即记）
