# Browser-Test-CLI 设计

> 创建日期: 2026-08-15 15:35
> 场景: 前端渲染验收需要确定性 DOM 断言工具（落地 AGENTS.md「CDP DOM 断言」纪律）——拿原项目调研的 browser-use（107.6k★，已在 openhands-sdk venv 0.11.9）包装成本项目 CLI。
> 关联 spec: `project_develop_docs/specs/modules/browser-test-cli.md`

## 目标终态

`built-in-cli/browser-test/` 独立 CLI（CLI Harness 标准）——Node 壳（参数解析/JSON 契约/错误码）+ spawn venv python（browser-use 核心：headless Chrome CDP 控页面 + DOM 读取/断言）。agent/check/CI 调 `browser-test assert '<selector>' --expect '<text>'` 即得确定性验收结果（退出码 + JSON）。

## 架构

```
built-in-cli/browser-test/
├── package.json          独立包（@mypi/browser-test，scripts: self-test/test）
├── bin/browser-test.js   全局命令包装器（tsx spawn main.ts，Windows cmd 通用——照抄 window-facts/bin）
├── src/cli.ts            Node 壳：参数解析（--flag/--json）+ help --json 契约 + spawn venv python + JSON 透传
├── src/types.ts          类型单一事实源（CliOptions/CommandResult/BrowserTestResult/ErrCode）
├── python/browser_core.py Python 核心：browser-use Agent 直控或 playwright API → open/read/assert → stdout JSON
├── browser-test.test.ts  Node 壳单测（mock python 输出：契约/参数/错误码）
└── python/browser_core.test.py  python 核心测试（data: URL 真 headless 断言）
```

```mermaid
graph TD
    subgraph "调用方"
        AGENT[agent / check / CI]
    end
    subgraph "browser-test CLI（built-in-cli/browser-test/）"
        SHELL[bin/browser-test.js<br/>tsx spawn src/cli.ts]
        NODE[src/cli.ts Node 壳<br/>参数解析 + help --json + JSON 契约]
        PY[python/browser_core.py<br/>browser-use + playwright]
    end
    subgraph "外部"
        VENV[openhands-sdk venv<br/>browser-use 0.11.9]
        CHROME[headless Chrome<br/>CDP]
        PAGE[目标页面<br/>如观测页 8124]
    end
    AGENT -->|"browser-test open/read/assert"| SHELL
    SHELL --> NODE
    NODE -->|"spawn（BROWSER_TEST_PYTHON env）"| PY
    PY -->|"import browser_use / playwright"| VENV
    VENV -->|"launch headless"| CHROME
    CHROME -->|"CDP 控 + DOM"| PAGE
    PAGE -->|"DOM 文本"| PY
    PY -->|"stdout JSON"| NODE
    NODE -->|"退出码 + JSON"| AGENT
```

## 类型定义（先于实现）

```ts
// src/types.ts —— 单一事实源
export type BrowserTestCommand = "open" | "read" | "assert" | "help" | "self-test";

export interface OpenArgs { url: string; wait?: number; }
export interface ReadArgs { url?: string; selector?: string; }
export interface AssertArgs { url?: string; selector: string; expect?: string; }

export type BrowserTestResult =
  | { ok: true; kind: "open"; title: string; url: string }
  | { ok: true; kind: "read"; selector: string | null; text: string; count: number }
  | { ok: true; kind: "assert"; found: true; text?: string; matched?: boolean }
  | { ok: false; kind: "assert"; found: boolean; reason: string; matched?: boolean };

// stdout 契约（CLI Harness）
export interface CliOk { status: "ok"; data: BrowserTestResult; }
export interface CliErr { status: "error"; code: string; message: string; }
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 前端渲染确定性验收（DOM 断言） | 通用浏览器操作（点击/输入/多步）——后续按需 |
| browser-use 底座封装（venv python 核心） | OCR 内容理解（归小脑感知层） |
| CLI Harness 契约（help --json/JSON/错误码） | MCP 工具面（CLI 先行） |
| Node 壳零 npm 依赖 | 不碰用户真实浏览器（headless 隔离） |

## 关键流程

### agent 调用 assert（确定性验收主链路）

```mermaid
sequenceDiagram
    participant A as agent
    participant N as Node 壳 cli.ts
    participant P as python core
    participant B as browser-use<br/>(venv + headless Chrome)
    participant D as 目标页面 DOM
    A->>N: browser-test assert "#conn-status" --expect "已连接" --url http://127.0.0.1:8124/
    N->>N: 参数解析 + 契约校验（缺参 → ERR_BROWSER_INVALID_PARAMS）
    N->>P: spawn venv python browser_core.py assert ...
    P->>B: browser-use 打开 URL → page.content() / query_selector
    B->>D: CDP 控 headless Chrome 导航 + DOM 查询
    D-->>B: DOM 节点文本
    B-->>P: 文本
    P->>P: 确定性断言：元素存在 / textContent 包含 expect
    P-->>N: {"status":"ok","data":{"ok":true,"kind":"assert","found":true,...}}
    N-->>A: 退出码 0 + JSON
```

### venv python 定位（no-user-path 落地）

```mermaid
flowchart TD
    START[Node 壳启动] --> ENV{BROWSER_TEST_PYTHON<br/>env 已设?}
    ENV -->|是| USE[直接用]
    ENV -->|否| FALLBACK[平台自适应回退：<br/>openhands-sdk .venv 相对探测<br/>→ 系统 python]
    USE --> SPAWN[spawn python browser_core.py]
    FALLBACK --> SPAWN
    SPAWN --> CHECK{browser_use import 成功?}
    CHECK -->|否| ERR[ERR_BROWSER_SPAWN<br/>+ 缺失指引]
    CHECK -->|是| RUN[执行命令]
```

## Python 核心（browser_core.py）

- **playwright API 直调**（venv 补装的 playwright 1.62.0——browser-use 0.11.9 实际依赖 cdp-use 非 playwright，2026-08-15 封装实测后补装，`from playwright.sync_api import sync_playwright`）——**确定性 DOM 操作不经 LLM**（browser-use 的 LLM agent 能力后续按需）
- 流程：`sync_playwright → chromium.launch(headless) → new_page → goto(url, wait_until="networkidle" 或固定 wait) → 断言/读取 → 关闭`
- 输出：stdout 单行 JSON（成功 `{"status":"ok","data":{...}}` / 失败 `{"status":"error","code":"ERR_BROWSER_*","message":"..."}`）
- 错误映射：goto 超时 → `ERR_BROWSER_NAVIGATE`；selector 语法错 → `ERR_BROWSER_INVALID_PARAMS`；browser-use 缺失 → `ERR_BROWSER_SPAWN`；assert 未命中 → `{ok:false, found:false}`（业务失败非进程错误，退出码 1）

## 关键决策（补充 spec 决策表，落地细节）

| 决策 | 内容 | 理由 |
|------|------|------|
| browser-use 用法 | **playwright API 直调**（venv 补装的 playwright，非 browser-use 自带——browser-use 0.11.9 依赖 cdp-use），不用 browser-use LLM Agent | 前端验收 = 确定性 DOM 断言，不经 LLM（browser-use 的 AI agent 编排是另一能力，首版不引入） |
| headless 模式 | `chromium.launch(headless=True)` | 验收不需要可见浏览器；CDP 隔离不碰用户 Chrome |
| 等待策略 | `wait_until="networkidle"`（默认）+ `--wait <ms>` 显式追加 | SPA（观测页）渲染需等 JS 执行；networkidle + 可调等待 |
| 断言语义 | 元素存在（默认）/ textContent 包含 `--expect` | 存在性 = 确定性；文本匹配 = 子串包含（防渲染差异），精确匹配后续按需 |
