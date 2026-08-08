# Computer-Use Verify CLI 设计

> 创建日期: 2026-08-03 11:55
> 场景: spec `computer-use-verify` 落地设计——Windows OCR 通道的渲染内容检测 CLI（CLI Harness 合规）。研究依据：`2026-08-03-1127-computer-use-non-multimodal-tools.md`（程序性接口范式：结构化文本通道 + 单一命令封装，agent 编排自由度归零）。
> 状态: 草稿

## 1. 架构

### 1.1 双层结构（Node 壳 + Python 核心）

OCR 依赖 winrt（Python 投影包，装在项目 venv），项目 CLI 惯例是 Node 入口——**Node 壳负责 CLI 契约（参数解析/help/JSON 输出），spawn venv python 执行 OCR 核心**：

```
built-in-cli/computer-use/
├── package.json          独立包（@mypi/computer-use，脚本 verify）
├── bin/verify.js         Node CLI 入口（help --json / check / self-test）
├── src/verify-cli.ts     Node 侧：参数解析 + spawn venv python + JSON 转发
└── python/ocr_check.py   Python 核心：截图 → Windows OCR → 报错检测 → JSON
```

```
agent 调用: computer-use-verify check --file x.md
  → bin/verify.js（Node，CLI Harness 契约）
    → spawn .mypi/mcp/venv/Scripts/python.exe python/ocr_check.py --file x.md
      → 全屏截图 → winrt OCR → 关键词检测 → stdout JSON
    → 解析 JSON → stdout 输出（CLI Harness 格式）
```

### 1.2 关键决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| Node 壳 + Python 核心 | 双层 | OCR 必须走 venv python（winrt 包），CLI 契约走 Node（项目惯例，tool-naming 检查） |
| venv python 定位 | 复用 `.mypi/mcp/venv` | winrt 包已装（实验资产），不新增虚拟环境 |
| 检测前置 | 目标渲染需已在屏幕上（调用方用 mcp_call 打开+预览） | MVP 不编排打开（spec 决策）；检测层只管截图+OCR+判报错 |
| 语言 | 默认 `auto`（引擎第一个可用语言），可 `--lang` 指定 | 本机 zh-Hans-CN；mermaid 报错为英文，实测 zh 引擎可读英文文本 |

## 2. Python 核心（ocr_check.py）

### 2.1 OCR 管线（实测验证过的调用链）

```
ImageGrab.grab() 全屏截图 (0.1s)
  → PNG bytes → InMemoryRandomAccessStream + DataWriter.write_bytes
  → store_async() → stream.seek(0)
  → BitmapDecoder.create_async(stream)
  → get_software_bitmap_async()    ← 无参（传 BitmapPixelFormat 报 Invalid parameter count）
  → OcrEngine.try_create_from_language(Language(tag))
  → recognize_async(bitmap) (0.6s)
  → OcrResult.text
```

### 2.2 报错检测

```
MERMAID_ERROR_RE = /(parse error|expecting|error on line|unexpected)/i
命中 → 提取命中行原文（OcrResult.lines 按行，取命中行 ±1 上下文）
输出 { found: true, lines: [...] } / { found: false }
```

mermaid 渲染报错文本特征（VS Code 预览实测）：
```
Parse error on line 3:
... A[Start] --> B[End
----------------------^
Expecting 'SQE', 'DOUBLECIRCLEEND', ...
```

### 2.3 错误处理（错误码映射）

| Python 异常/条件 | JSON 错误码 |
|-----------------|------------|
| 无可用识别语言 | `ERR_OCR_LANG_MISSING` |
| OcrEngine 创建失败 | `ERR_OCR_ENGINE_FAILED` |
| 截图失败（无桌面会话/权限） | `ERR_SCREENSHOT_FAILED` |
| winrt 运行时缺失/投影错误 | `ERR_OCR_INIT_FAILED` |
| 参数错误 | `ERR_INVALID_PARAMS` |

Python 侧统一输出 `{"status":"error","code":"...","message":"..."}`（Node 壳透传）。

## 3. Node CLI 契约（bin/verify.js + src/verify-cli.ts）

### 3.1 子命令

| 子命令 | 行为 |
|--------|------|
| `help --json` | CLI Harness 自描述（命令列表 + 参数 Schema） |
| `check --file <path> [--lang <tag>]` | 截图 + OCR + 报错检测 → JSON |
| `self-test` | 自测试：跑一次截图+OCR 管线（无头环境失败时输出 error JSON，容错） |

### 3.2 venv python 定位

- 环境变量 `MYPYI_VENV_PYTHON` 覆盖（避免硬编码路径——项目规则）
- 默认回退：`.mypi/mcp/venv/Scripts/python.exe`（相对项目根 resolve 绝对路径）
- 找不到 → `ERR_VENV_MISSING`

### 3.3 输出格式（CLI Harness）

```json
{"status":"ok","data":{"file":"...","ocr":{"lang":"zh-Hans-CN","chars":2341,"duration_ms":600},"mermaid_error":{"found":true,"lines":["..."]}}}
```

## 4. 测试策略

| 层 | 测试 | 方式 |
|----|------|------|
| 检测逻辑（正则） | 命中/未命中/边界 | Node 单测（import 检测函数） |
| 参数解析 | check/help/self-test 参数 | Node 单测 |
| Python 管线 | venv python 存在 + 导入 winrt 成功 | 单测（不真截图——无头环境失败容错） |
| 端到端 | self-test 真跑截图+OCR | 手动验证（有屏幕时），输出 JSON 人工核对 |

> 真实截图/OCR 不做 CI 依赖（无头环境失败是预期），端到端用手动验证闭环（用户上次实测通过：0.6s 识别 VS Code 内容）。

## 5. 与已有资产的关系

- `experimental/computer-use/ocr-probe.py` → 提炼为 `python/ocr_check.py`（探针变正式核心）
- `experimental/computer-use/SKILL.md` → 更新：告诉 agent 优先用 `computer-use-verify` CLI，替代手动编排截图+OCR
- check 的 `computer-use-hint` → hint 文案更新：提示 agent 用 `computer-use-verify` 闭环（替代"打开 VS Code 预览"手工指引）
- `experimental/computer-use/README.md` → 记录 CLI 落地的验证结果

## 6. 风险与降级

| 风险 | 降级 |
|------|------|
| OCR 识别质量差（小字/低对比度） | 概率性语义：found=false 时提示"确认预览可见"；agent 可忽略（info 级） |
| 无头环境截图失败 | error JSON（`ERR_SCREENSHOT_FAILED`），调用方（agent）知道环境不支持 |
| 语言包缺失 | `ERR_OCR_LANG_MISSING`，提示装语言包或用 --lang |
| 预览未打开（OCR 读到别的屏幕内容） | found=false + hint 提示"确认目标渲染在屏幕上"（CLI 无法验证屏幕内容归属） |
