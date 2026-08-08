# openhands-ocr 设计（OCR 感知引擎，双通道：TS Paddle + Python winrt）

> 创建日期: 2026-08-09 06:30
> 场景: 用户拍板"移植这套 OCR 工具"（2026-08-09）——参考源已实现并优化（S12 常驻、v6 字典解析、双通道合并择优），实测可用。按本项目标准移植为独立感知引擎 `src/ocr/`，供后续 screen/e2e 观测链路消费（computer-use 未注册，引擎层不注册）。
> 关联 spec: `project_develop_docs/specs/modules/ocr.md`

## 目标终态

`src/ocr/` 是一个零依赖（不 import 其他业务模块）的 OCR 感知引擎：**双通道**——TS 侧 PaddleOCR（onnxruntime-node 本地推理，中文强）+ Python winrt 子进程（Windows 原生 OCR，英文小字准），`merge.ts` IoU 匹配择优合并。外部依赖仅 3 个（npm onnxruntime-node / venv winrt / 模型文件），路径全 env 注入。

## 架构

```
┌──────────────────────────────────────────────────────────────┐
│ 消费方（screen_*/e2e_* 观测链路，后续接入）                    │
└───────────────────────────┬──────────────────────────────────┘
                            │ OCR 调用（Buffer/路径 → 文本块）
┌───────────────────────────▼──────────────────────────────────┐
│ src/ocr/（感知引擎，零依赖）                                   │
│  ┌────────────┐   ┌─────────────┐   ┌────────────────────┐  │
│  │ PaddleOcr  │   │ WinOcrServer│   │ merge.ts           │  │
│  │ (paddle.ts)│   │ (win-ocr.ts)│   │ IoU 匹配 + 择优合并 │  │
│  │ det/rec    │   │ 子进程管理  │   └────────────────────┘  │
│  │ 批量推理   │   │ 队列/自愈   │                            │
│  └─────┬──────┘   └─────┬───────┘                            │
│        │ onnxruntime    │ spawn                              │
└────────┼────────────────┼────────────────────────────────────┘
         ▼                ▼
  .mypi/models/      .mypi/ocr-venv/
  PP-OCRv6_small     python win-ocr.py --serve
  {det,rec}_onnx      （Windows.Media.Ocr，engine_cache）
```

```mermaid
graph TD
    C[消费方 screen/e2e 观测] -->|Buffer 图 / 路径| P[PaddleOcr paddle.ts]
    C -->|Buffer 图 / 路径| W[WinOcrServer win-ocr.ts]
    P -->|onnxruntime-node 本地推理| M[模型 .mypi/models/PP-OCRv6_small]
    W -->|spawn stdio P:base64 / F:path 协议| PY[python win-ocr.py --serve]
    PY -->|winrt Windows.Media.Ocr| OCR[Windows 原生 OCR 引擎缓存]
    P -->|blocks 带 conf| MG[merge.ts IoU+择优]
    W -->|lines| MG
    MG -->|OcrBlock[] source 标记| C
```

## 类型定义（先于实现）

```typescript
// src/ocr/types.ts — 模块类型单一事实源
export interface OcrBlock {        // 合并后识别块
  text: string;
  x: number; y: number; w: number; h: number;
  conf: number;                     // Paddle CTC 置信度（win 通道无 conf）
  source: "paddle" | "win";         // 来源标记（win_ocr_lines 统计依据）
}
export interface WinOcrLine { text: string; x: number; y: number; w: number; h: number; }
export interface WinOcrResult {
  ok: boolean;
  lines: WinOcrLine[];
  lang: string;
  ms: number;
  error?: string;                   // best-effort：ok:false + error
}
export interface PaddleOcrOptions { modelsDir?: string; }   // OCR_MODELS_DIR env 覆盖
export interface WinOcrServerOptions { venvPy?: string; spawnImpl?: unknown; }  // 测试注入
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| Paddle 引擎（det/rec 批量推理 + parseV6Dict） | screen_* 工具面（mcp-server.ts，14 工具，后续） |
| win 通道（win-ocr.py + WinOcrServer 子进程管理） | 截图/输入 FFI（koffi，Win32 外设） |
| 双通道合并（IoU + qualityScore 择优） | 感知消化（no_progress/content_changed，screen 链路） |
| 模型/venv 路径 env 注入 | nuphus 集成（已死，仅模型回退源） |

**外部依赖**（3 个，均非业务耦合）：
- npm `onnxruntime-node@1.20.1`（Paddle 推理，原生模块）
- venv winrt 3.2.1（`src/ocr/win-ocr.py` 运行）
- 模型文件 `.mypi/models/PP-OCRv6_small_{det,rec}_onnx/`（~30MB）

## 关键流程

### 双通道 OCR + 合并（感知核心）

```mermaid
sequenceDiagram
    participant C as 消费方
    participant P as PaddleOcr
    participant W as WinOcrServer
    participant M as merge.ts
    participant PY as win-ocr.py（常驻）

    C->>P: ocrRgba(rgba, w, h)
    P->>P: det 全图 1 次 + rec 批量 [N,3,48,320]
    P-->>C: blocks[]（带 conf）
    C->>W: ocr(Buffer) → P:base64
    W->>PY: P:<base64>（stdin 逐行）
    PY-->>W: {ok, lines[]}（engine_cache 复用）
    W-->>C: WinOcrResult
    C->>M: mergeOcrTexts(blocks, lines)
    M->>M: IoU 0.2 匹配 + 归一化文本 + qualityScore 择优
    M-->>C: OcrBlock[]（source 标记）
```

### win-ocr.py 常驻模式（S12 优化）

```mermaid
sequenceDiagram
    participant W as WinOcrServer
    participant PY as win-ocr.py --serve
    participant OCR as Windows.Media.Ocr

    W->>PY: spawn（lazy 首次）
    W->>PY: stdin "P:<base64>"
    PY->>OCR: engine_cache[lang] ?? 创建
    OCR-->>PY: recognize_async → lines
    PY-->>W: stdout JSON {ok, lines, ms}
    Note over W,PY: 二次调用：engine_cache 命中（10ms vs 80ms）
    Note over W,PY: 崩溃 → exit 事件清引用 + 队列 pump 自动重启
```

## 设计原则

- **独立引擎零依赖**：src/ocr/ 不 import 任何业务模块——纯感知能力，消费方任意接入
- **双通道互补**：Paddle（中文/全图）+ win（英文/系统小字）——IoU 匹配择优，不重叠各自保留，`source` 标记来源
- **坑位函数原样移植**：parseV6Dict（v6 字典 YAML 单引号转义 `''` + 全角空格 U+3000 历史根因）——不重写
- **best-effort 失败隔离**：win 通道失败返回 {ok:false}（不抛），Paddle 兜底；win-ocr.py 单次失败不退出（--serve 常驻）
- **S12 常驻省启动**：--serve 模式 engine_cache 复用（实测 10ms/次 vs 一次性 139ms）；WinOcrServer lazy 拉起 + 队列串行 + 崩溃自愈
- **env 注入不硬编码**：OCR_MODELS_DIR / OCR_VENV_PY 全环境变量；模型项目内 `.mypi/models` 优先
- **不注册**：引擎层（computer-use 未注册拍板延续），供 e2e_*/screen 观测链路后续消费
