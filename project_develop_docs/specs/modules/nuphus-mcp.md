# Nuphus-MCP 集成规格（computer use 全面接入）

> 创建日期: 2026-08-03 12:05
> 场景: mypi 需要可靠的 computer use 通道。Windows-MCP（UIA 原生设计）agent 操作易踩坑（Type loc/label、App switch 切错窗口、accessibility 死锁、surrogate bug、预算机制）；nuphus-mcp（像素级 OCR+YOLO 元素表，模拟人看屏幕）更符合 agent 操作范式，且 PaddleOCR 中文强、生态持续维护。设计 `2026-08-03-1155-nuphus-mcp.md` + design `nuphus-mcp.md`（用户已评审 v2，决策：全面接入 + Windows-MCP 降级命令执行 + browser 裁剪 + YOLO Phase 2 + 不对比旧方案直接接入）。
> 状态: 草稿

## 业务场景

agent 需要 computer_use 完成"渲染内容检测"（如 mermaid 报错）和窗口操作（打开文件/预览/输入）。当前 Windows-MCP 的 UIA 路线对 agent 不友好（面向人的设计），需切换到 nuphus-mcp 的像素级路线——**感知（desktop_perceive 元素表）+ 操作（hwnd 窗口/输入）全走 nuphus**，Windows-MCP 仅保留命令执行（PowerShell 打开文件）。

## 核心决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 主通道 | nuphus-mcp（MCP server 接入，复用 mcp_call） | 标准 MCP，npm 分发，0 行业务代码 |
| 感知 | `desktop_perceive`（PaddleOCR + 可选 YOLO） | 像素级元素表（id/kind/text/rect），中文强 |
| 操作 | nuphus 窗口/输入工具（hwnd 精确寻址） | 无 loc/label 坑、无模糊匹配 |
| Windows-MCP | 降级命令执行（PowerShell/FileSystem/Process） | nuphus 无 shell；命令执行保留 |
| nuphus browser | 裁剪不接入 | 已有 browser-use |
| YOLO | Phase 2 启用（OmniParser 导出 ONNX） | ~80MB 手动部署，Phase 1 不阻塞 |
| desktop_vision | 不启用 | BYOK 视觉，与不依赖多模态冲突 |

## 输入/输出契约

### mcp_call → nuphus 工具（MCP server 契约）

| 工具 | 输入 | 输出 | 用途 |
|------|------|------|------|
| `desktop_perceive` | （无） | `{elements: [{id, kind, text, rect, confidence, source}], ocr_count, yolo_available}` | 屏幕感知（主） |
| `desktop_windows_list` | （无） | `[{hwnd, title, position}]` | 窗口清单 |
| `desktop_window_activate` | `hwnd` | 激活确认 | 精确切窗口 |
| `desktop_input` | `{mode, hwnd, text?, send?, keys?}` | 输入确认 | hwnd 打字/热键 |
| `desktop_mouse` | `{action, x?, y?, ...}` | 执行确认 | 坐标点击/拖拽 |
| `desktop_screenshot` | `{path?, region?}` | BMP/base64 | 截图 |
| `mermaid-scan capture` | `--text <关键词>` / `--out <path>?` | `{found, element, region, out_path}` | 证据截图：元素 rect → 区域截图 |

### 检测闭环（mermaid 报错）

1. `mcp_call windows PowerShell` → `code <path>` 打开文件
2. `mcp_call windows Shortcut` → `ctrl+shift+v` 预览
3. `mcp_call nuphus desktop_perceive` → 元素表
4. agent 在元素表 text 搜 `Parse error`/`Expecting` → 命中 = 渲染报错（概率性，可忽略）

### 证据截图闭环（capture）

1. `mermaid-scan check --file <path>` 检测到报错 → 拿报错元素
2. `mermaid-scan capture --text "Parse error"` → perceive 元素表按 text 含关键词匹配 → 元素 rect `{x,y,w,h}` 转 region `{x,y,width,height}` → `desktop_screenshot {region, path}` 局部截图
3. 输出 `{found, element: {id, kind, text, rect, source}, region, out_path}`——元素表由 OCR（text）+ YOLO（icon）双重保障产生，截图即证据

## 功能范围

- **Phase 1（MVP）**：npm 安装 + config.toml 配置 + `desktop_perceive` 验证（PaddleOCR 自动下载）+ 窗口/输入工具验证 + SKILL.md 更新 + 端到端 mermaid 检测 + 实测延迟记录
- **Phase 2**：YOLO 部署（完成：onnx-community v2.0 直接可用）+ 检测薄封装（完成：mermaid-scan）+ 区域截图（进行中：mermaid-scan capture）
- **NOT in scope**：nuphus browser（裁剪）、desktop_vision（BYOK）、Windows-MCP UIA 操作

## 成功标准

1. `npm install @nuphus/nuphus-mcp` + config.toml 后，`mcp_call` 能调 `desktop_perceive`/`desktop_window_list`/`desktop_input`
2. 首次调用自动下载 PaddleOCR 模型（~14MB）；YOLO 缺失时 `yolo_available=false` 诚实报告
3. 端到端：Windows-MCP 打开+预览 → nuphus perceive → 元素表含 mermaid 报错文本 → agent 检测到
4. hwnd 精确窗口激活 + desktop_input 打字无 loc/label 坑
5. `npm run check` + `npm test` 通过
6. 零新增业务代码（纯配置 + 复用 mcp_call）
