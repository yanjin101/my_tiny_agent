# Nuphus-MCP 集成设计（computer use 全面接入：像素级感知 + 操作）

> 创建日期: 2026-08-03 12:10
> 更新日期: 2026-08-03 12:25（用户决策 v2：全面接入）
> 场景: 原 computer-use-verify 方案（Windows OCR CLI，已归档）因中文弱 + 引擎停滞被否。用户决策：**全面接入 nuphus-mcp**——Windows-MCP 是"为人设计"的原生 Windows 操作（UIA 控件树/hwnd/名称模糊匹配），agent 操作它易踩坑（实测：Type 要 loc/label、App switch 切错窗口、accessibility 未激活读不到内容、surrogate bug、预算机制）；nuphus 的**像素级路线（OCR 看文字 + YOLO 看图标 → 元素表 → 按坐标操作）模拟"人看屏幕"的原生逻辑**，更符合 agent 操作范式。研究依据 `2026-08-03-1155-nuphus-mcp.md`。
> 状态: 草稿（待用户评审）

## 1. 核心决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 操作+感知主通道 | **nuphus-mcp**（`desktop_perceive` + 窗口/输入工具） | 像素级 OCR+YOLO 元素表，模拟人看屏幕；无 UIA/accessibility/预算坑；PaddleOCR 中文强、生态持续维护 |
| Windows-MCP | **降级为"命令执行通道"**（仅保留 PowerShell/FileSystem 等系统级指令） | 系统级指令（`code` 打开文件等）nuphus 没有且命令执行可能更快；但不再用它的 UIA 操作（感知/输入） |
| nuphus browser 工具 | **裁剪不接入**（21 个 browser 工具不用） | 浏览器自动化已有 browser-use 预装，避免重复 |
| YOLO 图标检测 | **启用**（icon_detect.onnx ~80MB） | 像素级操作需要看图标（人看屏幕含图标）；来源：OmniParser（微软开源，MIT 许可） |
| `desktop_vision`（BYOK） | 不启用 | 与"不依赖多模态模型"定位冲突 |
| 检测解读 | agent 读元素表搜 mermaid 报错关键词（MVP） | 元素表含 text+rect+id，agent 直接解读 |

## 2. 架构

```
mypi agent
  ├─ mcp_call nuphus（主通道：感知 + 操作）
  │    ├─ desktop_perceive ── 本地 PaddleOCR + YOLO → 元素表 {id, kind, text, rect, confidence, source}
  │    ├─ desktop_windows_list / desktop_window_activate（hwnd 精确窗口寻址）
  │    ├─ desktop_input（hwnd 打字/热键）/ desktop_mouse（坐标点击/拖拽）
  │    └─ desktop_screenshot / desktop_window_screenshot（xcap 截图）
  ├─ mcp_call windows（降级：命令执行）
  │    └─ PowerShell / FileSystem / Process（系统级指令，如 code 打开文件）
  └─ mcp_call browser（browser-use，浏览器自动化——不变）
```

**全面接入的本质**：nuphus 是标准 MCP server（npm 发布 win32-x64 二进制），mypi 已有 `mcp_call` 客户端——接入 = 装包 + config.toml 加一节，与预装同构。感知和操作都走 nuphus（像素级），Windows-MCP 只剩命令执行。

## 3. 安装与配置（Phase 1）

### 3.1 安装

```bash
npm install @nuphus/nuphus-mcp   # meta 包，optionalDependencies 自动装 win32-x64 二进制
```

### 3.2 config.toml

```toml
[mcp.servers.nuphus]
command = "npx"
args = ["@nuphus/nuphus-mcp"]
enabled = true

[mcp.servers.windows]   # 降级：仅命令执行（PowerShell/FileSystem）
command = ".mypi/mcp/venv/Scripts/python.exe"
args = ["-m", "windows_mcp", "serve"]
enabled = true
```

### 3.3 模型（首次调用自动下载 + YOLO 手动部署）

| 模型 | 大小 | 来源 | 获取方式 |
|------|------|------|---------|
| PaddleOCR 三件套（det/rec/dict） | ~14MB | hf-mirror.com/SWHL/RapidOCR + gitee PaddleOCR | 首次 `desktop_perceive` **自动下载** |
| **YOLO icon_detect.onnx** | ~80MB | **OmniParser v2.0**（HuggingFace `microsoft/OmniParser-v2.0`，icon_detect_v3 基于 MIT 的 YOLOv9） | **手动**：下载权重 → 导出 ONNX → 放 `NUPHUS_MODELS_DIR`（或 `NUPHUS_MCP_YOLO_MODEL_URL` 提供） |

> YOLO 无稳定 URL 不自动下载（nuphus 源码），需手动部署。PaddleOCR 自动，YOLO 手动——Phase 1 可先只跑 PaddleOCR（`yolo_available=false` 诚实降级），YOLO 就绪后再启用。

## 4. 操作闭环（mermaid 渲染报错检测，nuphus 像素级）

```
1. 打开文件（Windows-MCP 命令执行——保留的唯一用途）：
   mcp_call windows PowerShell {command: "code <项目根>/.../README.md"}
   （或 nuphus desktop_input 在已激活的资源管理器打字——不建议，绕）
2. 预览 + 感知（nuphus）：
   mcp_call windows Shortcut ctrl+shift+v        → 打开 markdown 预览（命令执行通道发键）
   mcp_call nuphus desktop_perceive               → 元素表（OCR 文字 + YOLO 图标）
3. 解读（agent，零代码）：
   元素表 text 搜 mermaid 报错关键词（Parse error / Expecting / error on line）
   命中 → 报错行原文 + rect（屏幕位置）
   未命中 → 渲染正常或目标不可见（概率性，可忽略）
```

## 4b. 证据截图闭环（capture，区域截图）

```
1. 感知定位（nuphus，复用 check 后的屏幕状态）：
   mcp_call nuphus desktop_perceive    → 元素表（OCR+YOLO 双重保障：text 文字 / icon 图标）
2. 匹配（程序内）：
   元素表按 text 含关键词匹配第一个元素 → 取 rect {x, y, w, h}
3. 区域截图（nuphus）：
   mcp_call nuphus desktop_screenshot {region: {x, y, width: w, height: h}, path: <out>}
   → 保存 BMP（默认 .mypi/temp/capture-<ts>.bmp，已 gitignore）
4. 输出 JSON：{found, element: {id, kind, text, rect, source}, region, out_path}
```

**设计要点**：
- capture 是 mermaid-scan 的第二个子命令（check 检测 → capture 证据），agent 只声明 `--text` 关键词
- 定位依据是 perceive 元素表——由 OCR（读文字）与 YOLO（读图标）双重保障产生；截图把该区域从屏幕上"扣下来"给人/工具核对
- 不激活窗口：capture 复用当前屏幕状态（通常在 check 之后立即调用），MVP 不做窗口切换
- 未命中 → `found=false`（概率性，可忽略），不报错阻断

## 5. 分工表（更新版）

| server | 定位 | 用途 |
|--------|------|------|
| **nuphus**（主） | 感知 + 操作（像素级） | perceive 检测、窗口激活（hwnd）、截图、输入 |
| **Windows-MCP**（降级） | 命令执行 | PowerShell/FileSystem/Process、快捷键（打开文件/预览的前置） |
| **browser-use**（不变） | 浏览器自动化 | 网页文档/图表检测 |

## 6. 模型与成本

- PaddleOCR PP-OCRv4：~14MB 自动下载（首次）；YOLO icon_detect.onnx ~80MB 手动（OmniParser，MIT）
- ONNX Runtime：npm 分发内置（NuGet 拉取）
- 运行时：CPU 本地推理，无官方延迟数据——Phase 1 实测
- 零 API key、零外部服务、离线可用（模型就绪后）

## 7. 范围

- **Phase 1（MVP）**：npm 安装 + config.toml + `desktop_perceive` 调用验证（PaddleOCR 通道）+ 窗口/输入工具验证 + SKILL 更新 + 端到端（mermaid 报错可检测）+ 实测延迟（记录 nuphus 运行时性能参考）
- **YOLO 已启用**（2026-08-03）：下载 `onnx-community/OmniParser-v2.0_icon_detect/onnx/model.onnx`（80.3MB）→ `icon_detect.onnx` 放 `%APPDATA%\Nuphus\models`，实测 `yolo_available=true` + 32 图标元素——零导出直接可用。⚠️ 许可证 AGPL-3.0（onnx-community 标注），私有项目引入风险由用户知悉并决策
- **Phase 2**：检测薄封装（mermaid-scan 已完成）、区域截图（mermaid-scan capture 进行中——perceive 元素 rect → `desktop_screenshot` region，见 4b 节）
- **NOT in scope**：nuphus browser 工具（裁剪）、`desktop_vision`（BYOK）、Windows-MCP 的 UIA 操作（降级后不用）

## 8. 风险与降级

| 风险 | 降级 |
|------|------|
| nuphus 新项目（★18） | 锁定版本；核心风险在 desktop_perceive/window 工具稳定性 |
| YOLO 模型手动部署（80MB + 转换） | Phase 1 不依赖（`yolo_available=false` 诚实降级）；Phase 2 部署 |
| 模型下载依赖网络（首次） | 预下载到 NUPHUS_MODELS_DIR；`NO_MODEL_DOWNLOAD=1` 快速失败 |
| PaddleOCR 运行时延迟 | Phase 1 实测记录（不对比旧方案——用户决策直接接入，不回头比） |
| 命令执行仍依赖 Windows-MCP | 保留其 PowerShell/FileSystem（唯一用途）；nuphus 无 shell 是已知边界 |

## 9. 成功标准（Phase 1）

1. `npm install` + config.toml 后，`mcp_call` 能调 nuphus `desktop_perceive`/`desktop_window_list`/`desktop_input` 并返回正常结果
2. 首次调用自动下载 PaddleOCR 模型；YOLO 缺失时 `yolo_available=false` 诚实报告
3. 端到端：Windows-MCP 打开文件+预览 → nuphus perceive → 元素表含 mermaid 报错文本 → agent 检测到
4. 像素级操作验证：hwnd 精确激活窗口、desktop_input 打字（无 loc/label 坑）
5. `npm run check` + `npm test` 通过
6. 零新增业务代码（纯配置 + 已有 mcp_call 复用）
