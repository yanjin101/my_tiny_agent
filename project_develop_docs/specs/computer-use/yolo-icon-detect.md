# yolo-icon-detect — YOLO 图标检测（通用视觉元素检测工具）

> 创建日期: 2026-08-15 06:45
> 场景: 大脑"视觉记忆"痛点——鼠标遮挡误判（切输入法看不到图标真实状态）、OCR 无法识别图形元素（图标/按钮）。plan 58（Win32 视觉记忆）太复杂已归档。改走 **YOLO 通用视觉检测**（原项目 nuphus 验证过：OmniParser icon_detect onnx 80MB 本地推理，零视觉大模型）。试制已验证可行。

## 业务场景

大脑需要识别屏幕中的**图形元素**（图标/按钮/UI 控件）——OCR 只能读文本，图标（如输入法中/英图标、VS Code 工具栏）OCR 识别不了。YOLO 图标检测返回元素的像素框 + 置信度，大脑知道"这里有个图标/按钮，在哪"。与 OCR（文本）互补，构成大脑眼睛的完整感知（文本 + 图形）。

## 功能范围

### 什么要做

1. **YOLO 图标检测工具**：screen 工具面新增图标检测——输入截图区域，返回检测到的图标/按钮像素框 + 置信度
2. **Node 侧 onnxruntime**：复用本项目 OCR 的 Node onnxruntime（detect.ts 模式）——不引入 Python/ultralytics
3. **letterbox 640 预处理 + cxcywh→xyxy 后处理 + NMS**：正确实现（试制已确认格式，修复坐标映射 bug）
4. **挂 cu_observe**：大脑眼睛的"视觉"通道（与 cu_observe 感知类工具并列）

### 什么不做（Out of Scope）

- **不做视觉大模型**（VLM/VLA——用户排除，本地 YOLO 够用）
- **不做 Win32 视觉记忆**（plan 58 归档——光标/z-order/重叠，复杂度不值）
- **不做图标分类/语义理解**（YOLO 只给"有图标 + 位置"，不识别是啥图标）
- **不改 OCR 逻辑**（detect.ts 不动，YOLO 独立新模块）

## 约束

- **确定性优先**：YOLO 是本地 onnx 推理（onnxruntime 已装），非 LLM——但输出是模型概率（置信度阈值过滤），比 OCR 更"视觉"但仍是确定性可复现的
- **零新依赖**：onnxruntime-node 已装（1.20.1）；模型 80MB 放 `.mypi/models/icon_detect/`
- **Node 侧**（复用 detect.ts 模式）：不引入 Python/ultralytics（重依赖）
- **许可证**：icon_detect.onnx 来自社区（AGPL-3.0，原项目 nuphus-mcp.md 已标注风险）——用户知悉决策

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 方向 | **YOLO 图标检测**（替代 plan 58 Win32 视觉记忆） | 用户原话"plan 58归档 太复杂了 先做yolo这种通用性强的功能"——YOLO 通用（任何图形元素），Win32 空间原语太专用 | §业务场景 + §Out of Scope |
| 实现通道 | **Node onnxruntime**（复用 detect.ts 模式） | 本项目 OCR 已是 Node onnxruntime（1.20.1 装好）；不引入 Python/ultralytics（重依赖 + 不一致） | §约束 + §功能范围 |
| 输出契约 | **像素框 + 置信度**（cxcywh→xyxy + NMS，conf 阈值过滤） | 试制实证：输出 [1,5,8400] = cxcywh + conf；NMS 后稳定图标框 | §接口定义 |
| 挂载 | **cu_observe 视觉通道**（与 OCR 文本互补） | 大脑眼睛完整性——文本（OCR）+ 图形（YOLO） | §功能范围 4 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **主接缝 = 纯函数测试**：letterbox 预处理（mock 输入尺寸 → tensor 形状 + pad 断言）+ cxcywh→xyxy 转换 + NMS（mock 候选框 → 保留断言）——零真实模型依赖
- **实机验证**：真实截图 → YOLO 检测 → 图标框（冒烟）

## 接口定义

### screen 新工具（cu_observe 视觉通道）

```typescript
// 图标检测（YOLO——本地 onnx，返回像素框 + 置信度）
screen_icons {x?, y?, width?, height?}  // 可选：指定屏幕区域（默认全屏）
  → { ok, icons: [{x1, y1, x2, y2, conf}], count }
  // letterbox 640 → onnx 推理 → cxcywh→xyxy → conf 过滤 → NMS
  // 全屏/区域截图（复用 captureScreenRegion）
```

### 新模块（screen-mcp 内，独立于 OCR）

```typescript
// src/screen-mcp/src/vision/yolo.ts
export function preprocessYolo(rgba, width, height): { tensor: ort.Tensor, scale, padW, padH }  // 640 letterbox + /255
export function decodeYolo(output: Float32Array, scale, padW, padH, confThresh): Array<{x1,y1,x2,y2,conf}>  // cxcywh→xyxy + 回映射
export function nms(boxes, scores, iouThresh): number[]  // 非极大值抑制
```

## 成功标准

- [ ] screen_icons 返回图标像素框 + 置信度（真实截图检测）
- [ ] letterbox 预处理正确（640 letterbox + pad 回映射——修复试制 bug）
- [ ] NMS 正确（重叠框合并）
- [ ] Node onnxruntime 推理（复用 detect.ts 模式，零新依赖）
- [ ] 挂 cu_observe（OBSERVE_TOOL_NAMES + screen_icons）
- [ ] 纯函数测试 + 实机冒烟；npm run check --strict / npm test / npm run verify 全绿

## 待办/开放问题

- （2026-08-15）许可证取舍（AGPL onnx vs MIT pt+ultralytics）——用户拍板；默认用已下载 onnx（原项目 nuphus 同款）
