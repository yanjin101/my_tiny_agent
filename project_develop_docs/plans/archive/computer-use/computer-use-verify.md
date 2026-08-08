# Plan: computer-use-verify CLI（MVP：Windows OCR 渲染检测）

> 创建日期: 2026-08-03 12:05
> 场景: spec `computer-use-verify.md` + design `computer-use-verify.md` 落地——封装 Windows OCR 通道为 CLI Harness 合规命令，agent 用单一命令闭环"渲染内容报错检测"，替代手动编排截图+OCR。
> 状态: 待办（暂停——用户暂停开发，先研究 nuphus-MCP 参考轮子，可能影响方案）

## 目标

1. `computer-use-verify check --file x.md` → 全屏截图 → Windows OCR → mermaid 报错检测 → JSON
2. CLI Harness 合规（`help --json` / JSON 输出 / 自测试）
3. 零新依赖（复用项目 venv 的 winrt）
4. 自测试命令验证所有原始目标

## 步骤

### Step 1: Python 核心 `built-in-cli/computer-use/python/ocr_check.py`

- 从 `experimental/computer-use/ocr-probe.py` 提炼：
  - `capture_screenshot() -> bytes`（ImageGrab 全屏 PNG）
  - `ocr_text(png_bytes, lang) -> OcrResult 文本`（实测管线：流→解码→无参 bitmap→recognize_async）
  - `detect_mermaid_error(text) -> {found, lines}`（正则 `(parse error|expecting|error on line|unexpected)/i`，命中行 ±1 上下文）
- 参数：`--file <path>`（报告归属）、`--lang <tag>`（默认 auto=引擎第一可用语言）
- 输出：`{"status":"ok","data":{...}}` / `{"status":"error","code":"ERR_...","message":"..."}`
- 错误码：`ERR_OCR_LANG_MISSING` / `ERR_OCR_ENGINE_FAILED` / `ERR_SCREENSHOT_FAILED` / `ERR_OCR_INIT_FAILED` / `ERR_INVALID_PARAMS`
- 依赖：`PIL` + winrt 包（venv 已装），import 缺失 → `ERR_OCR_INIT_FAILED`

### Step 2: Node CLI 壳 `built-in-cli/computer-use/bin/verify.js` + `src/verify-cli.ts`

- 子命令：`help --json` / `check --file <path> [--lang]` / `self-test`
- venv python 定位：`MYPYI_VENV_PYTHON` 环境变量覆盖，默认 `.mypi/mcp/venv/Scripts/python.exe`（相对项目根 resolve），缺失 → `ERR_VENV_MISSING`
- spawn venv python 跑 `python/ocr_check.py`，stdout JSON 透传（错误码原样）

### Step 3: `built-in-cli/computer-use/package.json` + 根 package.json scripts

- `@mypi/computer-use` 独立包（对齐 check/teach/memory 结构）
- 根 package.json 加 `"verify:computer-use": "npx tsx built-in-cli/computer-use/bin/verify.js"`

### Step 4: 测试（`src/verify-cli.test.ts` 注册进 test/run-all.ts）

- 检测正则：命中（Parse error）/ 未命中 / 边界（大小写、Expecting）
- 参数解析：check 必填 --file、help、self-test
- venv python 存在性（不做真截图——无头环境容错）

### Step 5: 自测试命令（self-test 子命令）

- 跑一次截图+OCR 管线，输出 JSON：`{"status":"ok","data":{"screenshot":true,"ocr_chars":N,"duration_ms":N}}`
- 无头环境：`{"status":"error","code":"ERR_SCREENSHOT_FAILED",...}`（容错，不阻断）

### Step 6: 文档同步

- `experimental/computer-use/SKILL.md`：闭环步骤改为"用 computer-use-verify CLI"（替代手动截图+OCR 编排），保留 mcp_call 打开/预览指引
- check `computer-use-hint` hint 文案：提示用 `computer-use-verify` 闭环（改为指向 CLI，说明概率性可忽略）
- `experimental/computer-use/README.md`：补 CLI 落地记录

### Step 7: 验证

1. `npm run check` 全绿
2. `npm test` 全过
3. `verify.js help --json` 输出 Schema
4. 端到端手动验证（屏幕可见 mermaid 报错时）：`verify.js check --file <实验文件>` → `mermaid_error.found=true`
5. 自测试：`verify.js self-test` 输出 JSON

## 验收标准

- [ ] `help --json` 合规（命令列表 + 参数 Schema）
- [ ] `check` 对屏幕上 mermaid 报错输出 `found=true` + 报错行
- [ ] 渲染正常输出 `found=false`
- [ ] 测试全过 + `npm run check` 全绿
- [ ] 零新依赖（venv 内已装包除外）
- [ ] SKILL.md / hint 同步更新

## 风险

- 端到端（真截图+OCR）依赖屏幕环境：无头失败是预期（error JSON 容错），手动验证闭环
- OCR 识别质量：概率性语义（found=false 不阻断，agent 可忽略）
