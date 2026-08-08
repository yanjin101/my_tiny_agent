# Spec: openhands-ocr（OCR 感知引擎，双通道：TS PaddleOCR + Python winrt）

> 创建日期: 2026-08-09 06:20
> 场景: 用户拍板"移植这套 OCR 工具"（2026-08-09）——参考源已实现并优化（S12 常驻省 700ms、v6 模型字典解析、双通道合并择优），实测可用。按本项目标准移植为独立感知引擎模块，供后续 screen/e2e 观测链路消费（computer-use 未注册拍板延续，引擎层不注册）。

## 业务场景

agent 感知屏幕内容需要 OCR：**双通道设计**——TS 侧 PaddleOCR（PP-OCRv6_small ONNX 本地推理，中文强）+ Python winrt 子进程（Windows 原生 OCR，英文/系统小字准）。参考源实测：Paddle 英文 13px 小字错乱，Windows OCR 同图 100%（2026-08-05 e2e）。双通道 IoU 合并择优（置信度/乱码率/完整性/长度）。

## 功能范围

### 什么要做

- `src/ocr/` 模块（独立感知引擎）+ 测试
- **Paddle 通道（TS，onnxruntime-node 本地推理）**：
  - `paddle.ts` — 引擎（模型解析 + det/rec session + 批量推理）+ **parseV6Dict（坑位函数，原样移植，勿"优化"——v6 字典 YAML 单引号转义 + 全角空格历史根因）**
  - `detect.ts` / `recognize.ts` — det 前后处理 / rec 批量 [N,3,48,320] + CTC 解码带 conf
  - `bmp.ts` / `upscale.ts` / `gb2312.ts` — BMP 解码 / 2x 放大 / GB2312 一级字白名单
- **win 通道（Python + winrt）**：
  - `win-ocr.py` — Windows.Media.Ocr 封装（一次性 + `--serve` 常驻双模式，engine_cache 复用，best-effort 兜底）
  - `win-ocr.ts` — WinOcrServer（lazy 拉起 / 队列串行 / 崩溃自愈 / `P:`base64 / `F:`path 协议）
- **合并**：`merge.ts` — mergeOcrTexts（IoU 0.2 匹配 + 归一化文本包含 + qualityScore 择优：conf/乱码率/完整性/长度）+ lineMergePaddle
- **类型**：`types.ts` — OcrBlock（Paddle 识别块，conf?）/ UiElement（合并输出，source 标记）/ WinOcrLine / WinOcrResult / PerceiveResult 子集
- **依赖**：npm `onnxruntime-node@1.20.1`（新增，Paddle 推理）；venv（项目级，装 winrt 3.2.1）；模型文件（`.mypi/models/PP-OCRv6_small_{det,rec}_onnx/` ~30MB，env 可覆盖）

### 什么不做（Out of Scope，本次明确不做）

- **screen_* 工具面**（mcp-server.ts，14 工具）——screen 工具服务链路，computer-use 未注册，后续按需
- **截图/输入 FFI**（koffi：GDI 截图/鼠标/键盘/窗口）——Win32 外设，非 OCR 核心
- **感知消化**（digest.ts 的 no_progress/content_changed 确定性信号）——screen 链路组件，后续随 screen_* 移植
- **S9 并行/S10 自动放大编排**（耦合在 mcp-server.ts）——vision 层 API 提供，编排后续
- **nuphus 集成**（已死，仅模型文件回退源）——不移植外部 MCP 依赖
- **注册到工具面**（computer-use 未注册拍板延续）——引擎层，供消费方调用

## 约束

- **依赖方向**：src/ocr/ 零依赖（不 import openhands-client/其他模块）——独立感知引擎
- **onnxruntime-node**：原生模块，node 版本兼容性移植时验证（参考源锁定 1.20.1）
- **no-user-path**：模型目录（OCR_MODELS_DIR）/venv 路径（OCR_VENV_PY）全 env 注入；参考源 `resolveModelsDir` 的 `$APPDATA/Nuphus/models` 主目录回退 → 项目内 `.mypi/models` 优先 + env 覆盖，主目录回退保留作兜底（homedir()/APPDATA 是函数/env 访问非字面量，不命中 no-user-path）
- **Python 文件**：win-ocr.py 随模块（`src/ocr/win-ocr.py`），TS spawn 相对项目根探测
- **错误码**：win-ocr.py 用 `ERR_OCR_*`（ERR_OCR_LANG_MISSING/ENGINE_FAILED/RUNTIME/INIT_FAILED）；TS 侧沿用参考源 `ERR_SCREEN_MCP_*` 前缀（ERR_SCREEN_MCP_WIN_OCR_* / ERR_SCREEN_MCP_MODEL_MISSING）；best-effort（失败返回 {ok:false} 不抛）
- **测试**：merge/qualityScore/lineMergePaddle/parseV6Dict 纯函数单测 + win-ocr.py 真实 OCR 冒烟 + WinOcrServer 注入 mock spawn 队列/自愈

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 模块命名/放置 | `src/ocr/`（独立感知引擎） | 目录即信息：OCR 是独立感知能力（非 openhands 消费层）；Paddle+win 双通道聚合一处 | §功能范围 |
| 移植范围 | **vision 引擎层**（paddle/detect/recognize/bmp/upscale/gb2312/merge/win-ocr.ts + win-ocr.py），不含 screen_* 工具面/截图 FFI | 用户拍板"移植这套 OCR 工具"= OCR 能力；screen 工具服务链路 computer-use 未注册，后续按需 | §Out of Scope |
| parseV6Dict | **原样移植**（含注释，勿"重写优化"） | v6 字典解析是历史根因（全乱码：YAML 单引号转义 `''` + 全角空格 U+3000），调研明确标注 | §功能范围 |
| 注册策略 | **不注册**（引擎层） | computer-use 未注册拍板延续；供 e2e_*/screen 观测链路消费 | §Out of Scope |
| onnxruntime-node | 新增 npm 依赖（1.20.1） | Paddle 本地推理必需（原生模块）；参考源锁定版本，node 兼容验证 | §约束 |
| venv | 项目级新建（winrt 3.2.1 全套），env 注入路径 | 不复用参考源 venv（no-user-path + 可移植）；win-ocr.py 依赖 | §约束 |
| 模型文件 | `.mypi/models/PP-OCRv6_small_{det,rec}_onnx/`（~30MB），env 可覆盖 | 从参考源复制或 OCR_MODELS_DIR 指向；不硬编码路径 | §约束 |

## 测试接缝（Seam）

- **主接缝 1** = `src/ocr/ocr.test.ts`（纯函数单测）：mergeOcrTexts（IoU 匹配/择优/不重叠保留）/ qualityScore（conf 加成/乱码率衰减/完整性扣分）/ lineMergePaddle（行合并）/ parseV6Dict（单引号转义 + 全角空格——**坑位测试**）
- **主接缝 2** = `src/ocr/win-ocr.test.ts`：WinOcrServer 注入 mock spawn（venvPy/spawnImpl 覆盖）测队列串行/崩溃自愈/协议 `P:`base64 / `F:`path；win-ocr.py 真实 OCR 冒烟（生成测试图 → 识别 → 断言文本）
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 模块放置 | `src/ocr/` / `src/openhands-tools/vision/` / `built-in-cli/` | **`src/ocr/`** | OCR 独立感知能力（不属 openhands 消费层）；built-in-cli 是 CLI 工具集（OCR 是库）；独立模块边界清晰 |
| 2 | 移植范围 | vision 全层 / 仅 Paddle / 仅 win-ocr | **vision 全层（双通道）** | 用户拍板"这套 OCR 工具"= 完整双通道；单通道丢择优能力 |
| 3 | screen_* 工具面 | 一并移植 / **不移植** | **不移植** | computer-use 未注册；mcp-server 依赖截图 FFI（koffi）非 OCR 核心；后续按需 |
| 4 | parseV6Dict | 重写 / **原样移植** | **原样移植** | 历史根因（全乱码），重写风险高；调研明确标注 |
| 5 | 依赖 | 零新依赖（不移植）/ **onnxruntime-node** | **onnxruntime-node 1.20.1** | Paddle 本地推理必需；TS 侧推理（非 Python paddle），与参考源同版 |
| 6 | venv | 复用参考源 / **项目级新建** | **项目级新建** | no-user-path + 可移植（参考源 venv 路径不复制）；装 winrt 9 包 |
| 7 | 模型 | 复制到 .mypi/models / env 指向参考源 | **复制 .mypi/models + env 覆盖** | 可移植（不依赖参考源存在）；30MB 可接受 |

## 接口定义

```typescript
// src/ocr/types.ts（模块 types 单一事实源）
export interface OcrBlock {           // Paddle 识别块（无 source——合并后才有）
  text: string;
  x: number; y: number; w: number; h: number;
  conf?: number;                       // rec CTC top-1 均值置信度
}
export interface UiElement {          // 合并输出（双通道，source 标记来源）
  text: string;
  x: number; y: number; w: number; h: number;
  kind: string;                        // "text"；预留 "icon"（YOLO）
  source: "win" | "paddle";
  conf?: number;                       // paddle 侧 = CTC 均值；win 侧无信号 = 1
}
export interface WinOcrLine { text: string; x: number; y: number; w: number; h: number; }
export interface WinOcrResult { ok: boolean; lines: WinOcrLine[]; lang?: string; ms?: number; error?: string; }

// src/ocr/paddle.ts — Paddle 引擎
export class PaddleOcr {
  static async create(opts?: { modelsDir?: string }): Promise<PaddleOcr>;
  async ocrRgba(rgba: Uint8Array, w: number, h: number): Promise<OcrBlock[]>;
}

// src/ocr/win-ocr.ts — WinOcrServer（子进程管理）
export class WinOcrServer {
  constructor(opts?: { venvPy?: string; spawnImpl?: unknown });
  async ocr(input: Buffer | string, lang?: string): Promise<WinOcrResult>;  // Buffer→`P:`base64 / string→`F:`path
  close(): void;
}
export function winOcrImage(pngPath: string): WinOcrResult;       // 一次性（execFileSync）
export function winOcrImageAsync(pngPath: string): Promise<WinOcrResult>;  // 异步（best-effort）

// src/ocr/merge.ts — 双通道合并
export function mergeOcrTexts(paddleBlocks: UiElement[], winLines: WinOcrLine[]): UiElement[];
export function qualityScore(text: string, conf?: number): { score: number; reasons: string[] };
export function lineMergePaddle(blocks: UiElement[]): UiElement[];

// 环境变量（实现处自含解析——paddle.ts resolveModelsDir / win-ocr.ts resolveVenvPy）：
//   OCR_MODELS_DIR（默认 <root>/.mypi/models）/ OCR_VENV_PY（默认 <root>/.mypi/ocr-venv/Scripts/python.exe）/ OCR_PROJECT_ROOT / OCR_MODEL_VERSION（v6 默认，v4 回退）
```

```bash
# win-ocr.py（随模块，Python）
python win-ocr.py <图片路径> [--lang zh-Hans-CN]      # 一次性
python win-ocr.py --serve [--lang zh-Hans-CN]         # 常驻（P:base64 / F:path 协议）

# 错误码（win-ocr.py）
ERR_OCR_LANG_MISSING / ERR_OCR_ENGINE_FAILED / ERR_OCR_INIT_FAILED / ERR_OCR_RUNTIME / ERR_READ_IMAGE
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] ocr.test.ts 全绿（mergeOcrTexts/qualityScore/lineMergePaddle/parseV6Dict 纯函数——含坑位测试：单引号转义 + 全角空格）
- [ ] win-ocr.test.ts 全绿（WinOcrServer mock spawn 队列/自愈/协议 + win-ocr.py 真实 OCR 冒烟：生成测试图识别断言）
- [ ] Paddle 通道真实推理冒烟（可选，模型就绪后）：`PaddleOcr.create()` + ocrRgba 对测试图返回非空文本
- [ ] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]\|homedir\|APPDATA" src/ocr/` 无命中（豁免：测试文件内字体路径 / homedir()/APPDATA 函数与 env 访问——与 check no-user-path 语义一致）
- [ ] src/ocr/ 零依赖（不 import openhands-client/其他模块）
- [ ] 注册未接入（无 ToolRegistry 注册）

## 待办/开放问题

- screen_* 工具面（mcp-server.ts）与感知消化（digest.ts）：computer-use 链路，后续按需随 screen 工具服务移植
- S9 并行/S10 放大编排：vision 层 API 已含核心（merge/digest），编排后续
- 模型文件 30MB 入库 vs .mypi（运行时下载/复制）：先 .mypi（gitignore），后续评估
