# Design: yolo-icon-detect — YOLO 图标检测（通用视觉元素检测）

> 创建日期: 2026-08-15 06:50
> 场景: spec `project_develop_docs/specs/computer-use/yolo-icon-detect.md` 的终态设计——YOLO 本地检测屏幕图标/按钮（Node onnxruntime），作为大脑眼睛的"视觉"通道。**后续基于 YOLO 检测框做视觉记忆**（用户拍板：先 YOLO 再空间认知，效果更好）。
> 关联 spec: `project_develop_docs/specs/computer-use/yolo-icon-detect.md`

## 目标终态

`screen_icons` 工具：大脑 cu_observe 可查屏幕图标/按钮——输入区域（默认全屏）→ 截图 → YOLO 推理（Node onnxruntime）→ 返回像素框 + 置信度。与 OCR（文本）互补：OCR 读字，YOLO 看图。**未来视觉记忆**：基于 YOLO 检测框（元素位置/尺寸）推断空间关系（谁在前/重叠）——先有检测，再有空间。

## 架构

```mermaid
flowchart LR
    B[大脑 cu_observe] -->|screen_icons| L[brain-link 8125]
    L -->|tools/call 感知类| T[screen-tools 8123]
    T -->|截图 captureScreenRegion| S[GDI 截屏]
    T -->|screen_icons 实现| Y[YOLO 推理<br/>onnxruntime-node]
    Y -->|letterbox 640 + /255| M[icon_detect.onnx<br/>.mypi/models/]
    M -->|output0 [1,5,8400] cxcywh+conf| D[decode + NMS]
    D -->|像素框 + 置信度| B
```

**关键**：YOLO 是 Node 侧 onnxruntime（复用 OCR detect.ts 模式）——零新依赖，本地推理，确定性可复现。

## 数据流（screen_icons，时序）

```mermaid
sequenceDiagram
    participant B as 大脑
    participant T as screen-tools 8123
    participant Y as YOLO（onnxruntime-node）
    participant S as GDI 截屏

    B->>T: cu_observe screen_icons {x?,y?,width?,height?}
    T->>S: captureScreenRegion（默认全屏 / 指定区域）
    S-->>T: RGBA 像素
    T->>Y: preprocessYolo（letterbox 640 + /255 → tensor [1,3,640,640]）
    Y->>Y: onnx 推理 → output0 [1,5,8400]
    Y->>Y: decodeYolo（cxcywh→xyxy + 回映射原图坐标）+ nms（iou 0.5）
    Y-->>T: icons [{x1,y1,x2,y2,conf}]
    T-->>B: { ok, icons, count }
```

## 类型定义（先类型后实现）

### src/screen-mcp/src/vision/yolo.ts（新模块，独立于 OCR）

```typescript
import * as ort from "onnxruntime-node";

/** YOLO 预处理：letterbox 640（保持宽高比 + pad 114）→ /255 → NCHW f32 张量 */
export function preprocessYolo(
  rgba: Uint8Array, width: number, height: number,
): { tensor: ort.Tensor; scale: number; padW: number; padH: number } {
  // scale = min(640/w, 640/h)；newW/newH = round(w*scale)/round(h*scale)
  // letterbox：resize 到 newW×newH，pad 到 640×640（pad 值 114）
  // /255 归一化（不除均值——YOLO 用 0-1）
  // 返回 tensor [1,3,640,640] + scale/padW/padH（回映射用）
}

/** 输出解码：cxcywh → xyxy + 回映射原图坐标 + conf 过滤 */
export function decodeYolo(
  output: Float32Array,  // [1,5,8400] → [8400,5] cxcywh+conf
  scale: number, padW: number, padH: number, confThresh = 0.25,
): Array<{ x1: number; y1: number; x2: number; y2: number; conf: number }> {
  // 每候选：cx=(x-padW)/scale, cy=(y-padH)/scale, w,h 同理
  // x1=cx-w/2 ... conf > thresh 保留
}

/** NMS（非极大值抑制——重叠框合并，iou 0.5） */
export function nms(boxes: Array<{x1,y1,x2,y2}>, scores: number[], iouThresh = 0.5): number[] {
  // 按 conf 降序，保留与已选 iou<=thresh 的框
}
```

### screen 工具（screen_icons）

```typescript
screen_icons {x?, y?, width?, height?}  // 可选区域（默认全屏）
  → { ok, icons: [{x1,y1,x2,y2,conf}], count }
  // captureScreenRegion（复用）→ preprocessYolo → 推理 → decodeYolo + nms
  // 失败降级 { ok:false, error }（模型缺失/推理异常不阻断）
```

### OBSERVE_TOOL_NAMES（+screen_icons）

```typescript
OBSERVE_TOOL_NAMES = [..., "screen_icons"]  // YOLO 视觉通道
```

## 边界与依赖

- **依赖方向**：screen-mcp → onnxruntime-node（已有）+ captureScreenRegion（已有）+ icon_detect.onnx（.mypi/models/，已复制）
- **模型加载**：惰性单例（首次 screen_icons 加载，复用 session）——对齐 OCR 模型加载模式
- **零新依赖**：onnxruntime-node 1.20.1 已装
- **只读**：screen_icons 是观察（cu_observe 通道），无操作副作用

## 实施边界（plan 落地范围）

| 文件 | 改动 |
|------|------|
| `src/screen-mcp/src/vision/yolo.ts`（新） | preprocessYolo + decodeYolo + nms（纯函数，可单测） |
| `src/screen-mcp/src/vision/yolo.test.ts`（新） | 纯函数测试（letterbox 形状/pad、decode 回映射、nms 合并） |
| `src/screen-mcp/src/types.ts` | SCREEN_TOOLS + screen_icons |
| `src/screen-mcp/src/mcp-server.ts` | screen_icons 实现（截图 → YOLO → 结果）+ 惰性 session |
| `src/screen-tools/types.ts` | EXPOSED 17→18 + OBSERVE 6→10（+screen_icons） |
| `src/screen-tools/` 分发 | screen_icons 路由 |
| 测试 | screen-tools/brain-link 白名单断言更新 |
| 文档 | screen-mcp/screen-tools README + agent.md 同步（17→18 等） |

> 不改：OCR 逻辑（detect.ts 等）、操作类、cu_act、其他感知工具、e2e-mcp/brain-save。
