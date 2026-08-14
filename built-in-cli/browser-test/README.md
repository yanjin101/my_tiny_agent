# browser-test — 前端验收 CLI（headless Chrome DOM 确定性验收）

> 创建日期: 2026-08-15
> 场景: 端到端复测暴露前端观测面（brain-dashboard 8124）不可程序化验证——落地 AGENTS.md「用户观测面渲染验收必须用 CDP DOM 断言（确定性工程），不用 OCR 猜」。
> spec/design: `project_develop_docs/specs/modules/browser-test-cli.md` + `project_develop_docs/designs/browser-test-cli.md`

## 是什么

**前端验收工具**：`browser-test open/read/assert` 用 headless Chrome 打开 URL → 读 DOM 文本 → 断言元素存在/内容匹配 → 单行 JSON + 退出码。DOM 是页面真实状态的确定性通道（playwright 驱动 CDP），断言结果可程序化消费（check/CI/agent 自测调用）——替代"肉眼/OCR 猜"。

**确定性工程边界**：assert 只做确定性 DOM 断言（存在性/textContent 子串匹配），不做 OCR/概率判断；语义理解（"红色框是谁的"）归调用方 LLM。

**底座选型**：browser-use 0.11.9（107.6k★ 行业事实标准，OpenHands 即包装它）所在 venv——但**直接用其底层 playwright API**（确定性 DOM 操作，不经 browser-use 的 LLM Agent；AI 编排能力首版不用）。浏览器用系统 Chrome/Edge（playwright `channel="chrome"/"msedge"`），免下载 chromium、零硬编码路径。

**双层结构**（项目 CLI 惯例，参考 computer-use-verify）：Node 壳（CLI Harness 契约）+ spawn venv python 核心。

## 模块结构

```
built-in-cli/browser-test/
├── package.json          独立包 @mypi/browser-test（scripts: self-test / test）
├── bin/browser-test.js   全局命令包装器（tsx spawn src/cli.ts，Windows cmd 通用）
├── src/cli.ts            Node 壳：参数解析（--flag + --json 双支持）+ help --json 契约
│                         + spawn venv python + stdout JSON 透传 + 退出码
├── src/types.ts          类型单一事实源（命令参数/结果/错误码常量/help 契约）
├── python/browser_core.py Python 核心：playwright → headless Chrome → open/read/assert/self-test
├── browser-test.test.ts  Node 壳单测（mock python 输出，不真跑浏览器）
└── README.md             本文件
```

**venv python 定位**（no-user-path：禁止硬编码盘符路径）：
1. `BROWSER_TEST_PYTHON` env 优先（调用方注入）
2. 回退 `SERVICE_AGENT_SERVER_PY`（项目既有惯例，openhands-sdk python）
3. 再回退 `python` / `python3`（PATH）

自测/运行时报 `ERR_BROWSER_SPAWN` 时 message 提示"设置 BROWSER_TEST_PYTHON 指向含 browser-use/playwright 的 python"。

## 核心 API

### 命令契约

| 命令 | 行为 | 输出 |
|------|------|------|
| `open <url> [--wait <ms>]` | 打开 URL（headless Chrome，networkidle + 可选等待），返回页面标题 | `{status:"ok",data:{ok:true,kind:"open",title,url}}` |
| `read [--selector <css>] [--url <url>]` | 读 DOM 文本快照（无 selector = 整页 body 文本；有 = 匹配元素文本列表 join） | `{status:"ok",data:{ok:true,kind:"read",selector,text,count}}` |
| `assert <selector> [--expect <text>] [--url <url>]` | DOM 断言：元素存在性（默认）/ 文本子串包含（--expect） | 命中 `{status:"ok",data:{ok:true,kind:"assert",found:true,text?,matched?}}` + 退出码 0；未命中 `{status:"ok",data:{ok:false,kind:"assert",found:false,reason}}` + **退出码 1**（业务失败可阻断，非进程错误） |
| `self-test` | 探活：spawn python + playwright import + 打开 data: URL 断言 `#probe` | `{status:"ok",data:{ok,kind:"self-test",found,text}}` |
| `help --json` | 命令清单 + 参数 Schema（CLI Harness 契约，顶层输出） | CLIHelpResponse |

所有命令 stdout 单行 JSON；`--json` 显式开关（默认即 JSON 输出）。参数错误 → `{status:"error",code:"ERR_BROWSER_INVALID_PARAMS",message}`；venv python 缺失/import 失败 → `ERR_BROWSER_SPAWN`；goto 超时 → `ERR_BROWSER_NAVIGATE`；未知命令 → `ERR_UNKNOWN_COMMAND`。

### 用法示例

```bash
# 观测页 8124 验收：断言连接状态（首用场景）
browser-test assert "#conn-status" --expect "已连接" --url http://127.0.0.1:8124/ ; echo $?

# 读整页文本快照
browser-test read --url http://127.0.0.1:8124/

# 打开页面拿标题（SPA 渲染等待 2s）
browser-test open http://127.0.0.1:8124/ --wait 2000

# 探活（整条链路：Node 壳 → python → playwright → headless Chrome）
browser-test self-test
```

### 等待语义

- 默认 `wait_until="networkidle"` + 15s 超时（长连接页面可能触发 `ERR_BROWSER_NAVIGATE`——对观测类页面建议直接 `--wait <ms>` 配合）
- `--wait <ms>`：goto 完成后显式 `wait_for_timeout`（SPA 渲染等待，正整毫秒）

### 错误码

| 错误码 | 场景 |
|--------|------|
| `ERR_BROWSER_INVALID_PARAMS` | 参数错误（缺参/非法值/未知 flag——严格校验防拼错静默改变断言语义） |
| `ERR_BROWSER_SPAWN` | venv python 缺失 / playwright import 失败 / 浏览器不可驱动（message 提示 BROWSER_TEST_PYTHON） |
| `ERR_BROWSER_NAVIGATE` | goto 失败（15s 超时/网络错误） |
| `ERR_BROWSER_TIMEOUT` | 操作超时（预留） |
| `ERR_BROWSER_ASSERT` | 断言执行异常（预留） |
| `ERR_UNKNOWN_COMMAND` | 未知命令 |

### 测试

- Node 壳单测：`browser-test.test.ts`（mock spawn python 输出——help 契约/参数校验/错误码/JSON 透传/退出码），注册进 `src/test/run-all.ts`，`npm test` 全量覆盖；包内 `npm test` 独立跑
- 真实链路：`browser-test self-test`（不进 npm test——真浏览器慢，手动验证）
