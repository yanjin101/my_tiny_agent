# Computer-Use Verify CLI 规格（渲染内容 OCR 检测）

> 创建日期: 2026-08-03 11:45
> 场景: mypi 的 computer_use 能力实测暴露痛点——agent 非多模态 + computer_use 语料少，让 agent 编排多步 GUI 操作（切窗口/激活 accessibility/打开预览/抓取/解读）执行随机性大；skill 文档约束不够，需要**程序性接口**（用户决策：按 Windows OCR 做 `computer-use-verify`，研究报告 `2026-08-03-1127-computer-use-non-multimodal-tools.md` 结论落地）。MVP 用 Windows OCR 通道（本地、零依赖、实测 0.6s/全屏、不依赖 accessibility），封装成 CLI Harness 合规的单一命令。
> 状态: 草稿

## 业务场景

check 的 `computer-use-hint` 提示"文档含渲染内容（mermaid 图）未校验，可用 computer_use 验证"后，agent 需要一种**确定性的检测命令**闭环：对屏幕上可见的渲染内容，用**非多模态文本通道**（截图 → Windows OCR）提取文本，检测 mermaid 渲染报错（`Parse error on line N` / `Expecting ...`）。CLI 封装后 agent 只调一个命令，不编排多步 mcp_call，执行随机性归零。

## 核心决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 检测通道 | **Windows OCR**（系统内置） | 本地、零依赖、不依赖 accessibility（截图直读）、实测 0.6s/全屏、支持中文；无需多模态模型 |
| 封装形态 | **CLI**（CLI Harness 标准） | 程序性接口——agent 只调命令传参数，编排逻辑（截图/解码/OCR/检测）在程序内，随机性归零 |
| 报错检测 | OCR 全文搜 mermaid 报错关键词（`Parse error` / `Expecting` / `line N`） | 渲染报错文本是确定性的（VS Code 预览渲染层输出），关键词命中 = 有语法错误 |
| 打开文件/预览 | **MVP 不做**（调用方 agent 用 mcp_call 完成：`PowerShell code <path>` + `Shortcut ctrl+shift+v`） | MVP 极简：CLI 专注检测层；打开/预览是确定性 mcp 操作（非随机源）；Phase 2 再编排进 CLI |
| UIA 通道 | **MVP 不做**（OCR 为主通道） | OCR 不依赖 accessibility，绕开死锁；UIA 作为 Phase 2 主通道补充（accessibility 激活时更结构化） |

## 输入/输出契约

### 子命令 `check`

```
computer-use-verify check --file <path> [--lang <zh-Hans-CN|en-US|auto>]
```

| 参数 | 类型 | 说明 |
|------|------|------|
| `--file <path>` | string | 目标文件路径（用于报告归属；检测的是屏幕当前渲染） |
| `--lang` | string | OCR 语言标签，默认 `auto`（引擎可用语言第一个） |

### 输出（stdout JSON，CLI Harness 标准）

```json
{"status":"ok","data":{
  "file": "<path>",
  "ocr": {"lang": "zh-Hans-CN", "chars": 2341, "duration_ms": 600},
  "mermaid_error": {"found": true, "lines": ["Parse error on line 3: ..."]},
  "hint": "若 found=false 且文件已打开预览但无报错，说明渲染正常"
}}
```

`mermaid_error.found`：
- `true` → OCR 文本含 mermaid 报错关键词（命中行原文给出）
- `false` → 无报错关键词（渲染正常，或目标内容不可见——调用方需确认预览在屏幕上）

### 错误码

| code | 含义 |
|------|------|
| `ERR_OCR_LANG_MISSING` | OCR 引擎无可用识别语言（系统未装语言包） |
| `ERR_OCR_ENGINE_FAILED` | OcrEngine 创建失败 |
| `ERR_SCREENSHOT_FAILED` | 全屏截图失败 |
| `ERR_OCR_INIT_FAILED` | winrt OCR 运行时初始化失败（缺包/投影错误） |

## 功能范围

- **Phase 1（MVP）**：`check` 子命令——全屏截图 → Windows OCR → 文本 → mermaid 报错关键词检测 → JSON 输出；`help --json` 合规；自测试命令
- **Phase 2（完善）**：打开文件/预览编排进 CLI（`open` 子命令）；UIA 文本通道（accessibility 激活时优先）；OCR 词条位置框 → 按文本定位截图区域；`--region` 指定区域
- **NOT in scope**：多模态视觉理解（不做截图语义判断）、GUI 操作（点击/导航——那是 Windows-MCP 的活）、语法解析（不做 mermaid parser，检测渲染结果）

## 成功标准

1. `check` 对屏幕上显示 mermaid 报错的场景，输出 `mermaid_error.found=true` + 报错行原文
2. 渲染正常场景输出 `found=false`
3. `help --json` 输出命令 Schema（CLI Harness 合规）
4. 自测试命令输出 JSON（供 Agent 解析）
5. 零新依赖（venv 内已装 winrt 包，属实验资产；CLI 用项目 venv python）
6. `npm run check` + `npm test` 通过
