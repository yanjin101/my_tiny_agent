# openhands-ocr

OCR 感知引擎（双通道）——TS 侧 PaddleOCR（PP-OCRv6_small ONNX 本地推理，中文强）+ Python winrt 子进程（Windows 原生 OCR，英文/系统小字准），双通道 IoU 匹配择优合并。移植自参考源 `screen-mcp/src/vision/` + `openhand_service/tools/win-ocr.py`（参考源 = MYPI_REF），07 移植：独立引擎零依赖，供 screen/e2e 观测链路消费（computer-use 未注册，引擎层不注册）。

## 是什么

**双通道 OCR**（2026-08-05 实测依据：Paddle 英文 13px 小字错乱，Windows OCR 同图 100%）：

| 通道 | 引擎 | 强项 | 短板 |
|------|------|------|------|
| Paddle | PP-OCRv6_small（onnxruntime-node 本地推理） | 中文强、批量推理（220 框 3.7s→≤1.3s） | 英文小字 |
| win | Windows.Media.Ocr（winrt 子进程） | 系统字体/英文小字准 | 中文字间空格 |

`merge.ts` IoU 0.2 匹配 + qualityScore 择优（conf/乱码率/完整性/长度），不重叠各自保留，`source` 标记。

**定位（2026-08-09 spec 拍板）**：
- **独立引擎零依赖**（不 import 其他业务模块）——纯感知能力
- **不注册**（computer-use 未注册拍板延续）——供 e2e_*/screen 观测链路消费
- **parseV6Dict 原样移植**（v6 字典 YAML `''` 转义 + 全角空格 U+3000 历史根因，勿"优化"）
- **S12 常驻省启动**：win-ocr.py --serve engine_cache 复用（实测 10ms/次 vs 一次性 139ms）
- **best-effort 失败隔离**：win 通道失败 {ok:false} 不抛，Paddle 兜底

## 模块结构

```
src/ocr/
├── types.ts              ← 模块类型单一事实源（OcrBlock/UiElement/WinOcrLine/WinOcrResult + ENV）
├── paddle.ts             ← PaddleOcr 引擎（det/rec 批量推理 + parseV6Dict）+ resolveModelsDir
├── detect.ts             ← det 前后处理（preprocessDet/postprocessDet/expandBox）
├── recognize.ts          ← rec 批量 [N,3,48,320] + CTC 解码带 conf
├── bmp.ts                ← BMP 解码（rgba buffer）
├── upscale.ts            ← 2x 像素放大（S10 自动放大用）
├── gb2312.ts             ← GB2312 一级字白名单（乱码率判定）
├── merge.ts              ← 双通道合并（rectIou/qualityScore/normalizeText/lineMergePaddle/mergeOcrTexts）
├── win-ocr.ts            ← WinOcrServer（lazy 拉起/队列串行/崩溃自愈/P:F: 协议）+ winOcrImage/Async
├── win-ocr.py            ← Windows.Media.Ocr 封装（一次性 + --serve 常驻，engine_cache）
├── onnxruntime-node.d.ts ← onnxruntime-node 类型声明（包无自带 .d.ts，按使用面声明）
├── ocr.test.ts           ← 纯函数单测（merge/qualityScore/parseV6Dict 坑位，6 用例）
└── win-ocr.test.ts       ← WinOcrServer mock（队列/自愈/协议）+ win-ocr.py 真实冒烟（4 用例）
```

## 核心 API

- `PaddleOcr.create({modelsDir?})` + `ocrRgba(rgba, w, h)` —— Paddle 通道（OCR_MODELS_DIR env 覆盖，默认 `.mypi/models/PP-OCRv6_small`）
- `WinOcrServer({venvPy?, spawnImpl?})` + `ocr(Buffer|string)` + `close()` —— win 通道常驻（Buffer→P:base64 / string→F:path，队列串行，崩溃自愈）
- `winOcrImage(path)` / `winOcrImageAsync(path)` —— 一次性/异步封装（best-effort）
- `mergeOcrTexts(paddleBlocks, winLines)` / `qualityScore(text, conf?)` / `lineMergePaddle(elems)` —— 双通道合并
- 环境变量：`OCR_MODELS_DIR` / `OCR_VENV_PY`（默认 `.mypi/ocr-venv/Scripts/python.exe`）/ `OCR_PROJECT_ROOT` / `OCR_MODEL_VERSION`（v6 默认，v4 回退）

## 外部依赖

| 依赖 | 说明 |
|------|------|
| npm `onnxruntime-node@1.20.1` | Paddle 本地推理（原生模块） |
| venv winrt 3.2.1（`.mypi/ocr-venv/`） | win-ocr.py 运行（9 包） |
| 模型 `.mypi/models/PP-OCRv6_small_{det,rec}_onnx/`（~30MB） | Paddle det/rec 模型 + inference.yml 字典 |

## Scope 归属（07 移植）

| 组件 | Scope | 说明 |
|------|-------|------|
| PaddleOcr 引擎 | **App**（复用） | session 全局单例（模型加载一次，批量推理复用） |
| WinOcrServer | **App**（进程） | 常驻子进程（lazy 拉起，队列串行） |
| win-ocr.py 子进程 | **App**（进程） | --serve 常驻（engine_cache 复用） |

## 依赖方向

**零依赖**：src/ocr/ 不 import 任何业务模块（仅 node builtins + onnxruntime-node）——独立感知引擎。

## 详细设计

- 规格：`project_develop_docs/specs/modules/ocr.md`
- 设计：`project_develop_docs/designs/ocr.md`
- 实施：`project_develop_docs/plans/07-ocr.md`
- 参考源（参考源 = MYPI_REF）：`screen-mcp/src/vision/`（paddle/detect/recognize/bmp/upscale/gb2312/merge/win-ocr）+ `openhand_service/tools/win-ocr.py` + 研究 `2026-08-05-1139-screen-ocr-best-practice.md`

## 审查

**审查专家（模块级，`.agents/agents/`）**：
- 代码/spec 对照 → `openhandsocr-reviewer`（07 spec 决策表 + 已知坑）
- 文档/流程 → `openhandsocr-doc-reviewer`

**历史审查实例（可追溯，就近记录）**：
- （07 移植后记录——对抗式审查 new 实例，读 reviewer 文件注入知识，不 resume）
