# Browser-Test-CLI 规格（前端验收工具）

> 创建日期: 2026-08-15 15:30
> 场景: 端到端复测暴露前端观测面（brain-dashboard 8124）不可程序化验证——大脑输出重复、红色 error 框来源靠肉眼猜。项目硬规则「用户观测面渲染验收必须用 CDP DOM 断言（确定性工程），不用 OCR 猜」无落地工具。用户拍板：拿原项目调研的 browser-use（107.6k★ 行业事实标准，OpenHands 即包装它）给本项目新增前端验收 CLI。

## 业务场景

agent 需要**确定性验收前端渲染**（观测页 8124 / 任何网页）：打开 URL → 读取 DOM 文本 → 断言元素存在/内容匹配 → JSON 输出。替代"肉眼/OCR 猜"——DOM 是页面真实状态的确定性通道（CDP 驱动），断言结果可程序化消费（退出码 + JSON），供 check/CI/agent 自测调用。

## 功能范围

### 什么要做

- `browser-test open <url> [--wait <ms>]` — 打开页面（headless Chrome），可等待渲染；返回页面标题
- `browser-test read [--selector <css>] [--url <url>]` — 读 DOM 文本快照（无 selector = 整页 body 文本；有 selector = 匹配元素文本列表）；确定性文本
- `browser-test assert <css-selector> [--expect <text>] [--url <url>]` — **DOM 断言**：元素存在性（默认）/ 文本包含（--expect）；命中 → `{ok:true}` + 退出码 0；未命中 → `{ok:false, found, reason}` + 退出码非 0（供 check 阻断）
- `browser-test help --json` — CLI Harness 契约（version/cli/description/commands/params）
- `browser-test self-test` — 探活（spawn venv python + browser-use import + 打开 data: URL 断言——自测 JSON）
- 错误码 `ERR_BROWSER_*`（SPAWN/NAVIGATE/TIMEOUT/ASSERT/INVALID_PARAMS）

### 什么不做（Out of Scope）

- **通用浏览器操作**（点击/输入/表单/多步导航——browser-use 有但超出"前端验收"定位；后续按需加）
- OCR 内容理解（DOM 是确定性通道，OCR 只归小脑感知层用）
- 截图导出（`--screenshot` 待定，首版不做）
- 用户真实浏览器（headless 隔离——不碰用户登录态/主浏览器）
- MCP server 形态（CLI 先行；若后续要工具面再包）

## 约束

- **no-user-path 硬规则**：venv python 路径禁止硬编码盘符——`BROWSER_TEST_PYTHON` env 注入 + 平台自适应回退（参考 service-manager `SERVICE_AGENT_SERVER_PY`）
- **CLI Harness 标准**：help --json 契约必须满足 CLIHelpResponse（check cli-contract 强制）；stdout JSON；--json 参数双支持
- **确定性工程**：assert 用 DOM 确定性断言（存在性/textContent 匹配），不做 OCR/概率判断；语义理解（"红色框是谁的"）归调用方 LLM
- 零新 npm 依赖（browser-use 走 venv python，Node 壳零依赖——@modelcontextprotocol 等不引入）
- browser-use 版本：0.11.9（openhands-sdk venv 已装，锁该 venv 不新装）；**playwright 1.62.0 补装到同一 venv**（browser-use 0.11.9 实际依赖 cdp-use 非 playwright——2026-08-15 封装实测发现后补装，浏览器用系统 Chrome/Edge `channel` 回退零下载）
- headless 模式（页面渲染验收不需要可见浏览器）

## 核心决策

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 底座选型 | **browser-use**（107.6k★，Python，自带 playwright CDP 控 Chrome） | 用户"原项目有browser use工具 你拿过来用"；原项目 research 调研结论「行业事实标准——OpenHands 即包装它」；已在 openhands-sdk venv（0.11.9 import 实测成功）零安装；10k+★ 工具选型原则命中 | §约束 + §功能范围 |
| CLI 定位 | **前端验收工具**（open/read/assert DOM 断言），非通用浏览器操作 | 用户 AskUserQuestion 选「前端验收工具（推荐）」——贴合「CDP DOM 断言」纪律，最小命令集 | §业务场景 + §功能范围 |
| 首用场景 | **观测页 8124 验收** | 用户选「观测页 8124 验收（推荐）」——端到端复测暴露的红色框/重复输出问题用 CLI 确定性验证 | plan 54 验收 |
| 实现形态 | **Node 壳 + spawn venv python**（browser-use 核心）双层 | 照抄原项目 computer-use-verify 惯例（CLI 契约走 Node，OCR/浏览器核心走 venv python）；CLI Harness 合规 | §约束 + plan 54 |
| 确定性边界 | assert = 确定性程序；语义理解归调用方 | AGENTS.md「验证/验收 = 确定性工程 × Agent 混合驱动」——不能出错的环节用程序 | §功能范围 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **CLI 自测**（`browser-test self-test`）：spawn venv python + browser-use import + `data:` URL 打开 + DOM 断言——验证整条链路（Node 壳 → python 核心 → playwright → DOM）
- **cli-contract check**：`help --json` 满足 CLIHelpResponse（scanner 直接消费）
- **单测**：Node 壳参数解析/JSON 契约（mock python 输出）；python 核心 DOM 断言逻辑（data: URL 真浏览器）
- plan 验证方式直接引用本节

## 决策过程

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 底座 | browser-use / nuphus CDP / chrome headless --dump-dom | browser-use | 用户明确"拿过来用"；原项目调研结论「行业事实标准」；nuphus 是外部参考（★18 新项目，Rust 二进制）；`--dump-dom` 无交互/等待/断言能力且非标准 |
| 2 | 定位 | 前端验收（DOM 断言）/ 通用浏览器操作 | 前端验收 | 用户选「前端验收工具」；通用操作复杂度/风险高（碰真实页面），验收定位最小够用 |
| 3 | 实现层 | Node 壳 + venv python / 纯 Node（playwright npm）/ 纯 python CLI | Node 壳 + venv python | 项目 CLI 惯例 Node（tool-naming/CLI Harness）；playwright npm 是新依赖；browser-use 已在 venv 零安装 |
| 4 | 浏览器模式 | headless / 复用用户 Chrome | headless | 验收不需要可见浏览器；不碰用户会话；CDP 隔离干净 |

## 历史参考（参考源 = MYPI_REF）

- 原项目 `built-in-cli/computer-use/`（computer-use-verify 设计：`project_develop_docs/designs/archive/computer-use-verify.md`）——Node 壳 + python 核心双层结构参考
- 原项目 research `2026-08-03-0856-computer-use-best-practices.md` §3.5.1——browser-use 调研结论
