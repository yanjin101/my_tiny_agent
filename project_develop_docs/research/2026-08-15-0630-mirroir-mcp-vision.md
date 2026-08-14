# mirroir-mcp 视觉设计研究报告（对手项目的视觉通道拆解）

> 创建日期: 2026-08-15 06:30
> 场景: 用户在开发 plan 59（YOLO 图标检测）时，对比同类"给 agent 装眼睛"的 MCP server。精读 `jfarcand/mirroir-mcp`（clone 至 `D:/learn/agent/mirroir-mcp`）的视觉设计，拆解它的"屏幕即可寻址元素"范式，对照我项目 `screen_icons` / plan 59 的参考意义。
> 方法: 本地源码取证（clone 至 `D:/learn/agent/mirroir-mcp`）+ README/docs 文档。镜像目录: `Sources/mirroir-mcp/`（视觉编排）+ `Sources/HelperLib/`（视觉工具/类型）。
> 关联 plan: `project_develop_docs/plans/59-yolo-icon-detect.md`

## 核心结论（一句话）

**mirroir-mcp 的视觉设计 = 多后端可插拔识别（Apple Vision OCR + YOLO CoreML + 可选 AI 视觉）+ 统一"屏幕元素=可寻址 tap target"输出契约，配一套确定性启发式（坐标化、图标聚类、导航提示、网格叠加）把原始检测转化为 agent 可直接点击的元素。它的平台是 macOS/iPhone Mirroring（Swift + CoreML），操作层在我项目（Windows/TS）不可复用，但"可寻址元素"输出范式与 YOLO/OCR 双通道合并思路与本项目高度同构，可借鉴。**

## 1. 项目定位（修正此前基于搜索的推断）

| 维度 | 实证事实 |
|------|---------|
| 平台 | **macOS 15+**，Swift 主体（`Sources/` + `Package.swift`），目标 **iPhone Mirroring（iPhone 镜像）屏幕**；`Experimental support for macOS windows` |
| 定位 | 给任意 AI agent 预装"眼睛（describe_screen）+ 手（tap）"，围绕 **observe → reason → act** 循环 |
| 规模 | 33 个 MCP 工具；视觉核心分布在 `ScreenDescriber`（编排）+ `HelperLib`（视觉工具）+ `CoreMLElementDetector`/`AppleVisionTextRecognizer`（后端） |
| 输出范式 | **"屏幕 = 带点击坐标的可寻址元素列表"**，不是裸像素/裸文本 |
| 许可 | Apache-2.0 |

> ⚠️ 注意：mirroir-mcp **不是 Windows 桌面工具**（早期据此推测有偏差）。它与本项目可对比的是**视觉设计范式**，不是操作层。

## 2. 视觉架构总览（mermaid）

```mermaid
flowchart LR
    T[describe_screen / screenshot<br/>MCP 工具] --> S[ScreenDescriber<br/>单次截图编排]
    S --> B[ContentBoundsDetector<br/>内容边界检测 - Larger 模式去黑边]
    S --> R[TextRecognizing 后端<br/>可插拔]
    R --> V[AppleVisionTextRecognizer<br/>Vision OCR 文本+坐标]
    R --> Y[CoreMLElementDetector<br/>YOLO CoreML 元素检测]
    R --> A[VisionScreenDescriber<br/>AI 视觉（embacle 内嵌）]
    Y --> C[CompositeTextRecognizer<br/>后端结果拼接]
    V --> C
    C --> P[TapPointCalculator<br/>行聚类→图标行分类→向上偏移]
    S --> I[IconDetector<br/>OCR 空洞区图标聚类+显著性兜底]
    P --> O[DescribeResult<br/>elements + icons + hints]
    I --> O
    O --> G[GridOverlay<br/>坐标网格叠加到截图]
    G --> OUT[截图 base64 + 元素列表]
    O --> OUT
```

## 3. 五级视觉处理管线（实证）

### 3.1 SharedTapPoint vs 双通道源

- **统一内部类型** `RawTextElement`（`HelperLib/TapPointCalculator.swift`）：`text / tapX / textTopY / textBottomY / bboxWidth / confidence`——**保存完整 bbox**，供后面的 tap-point 计算用。
- **统一外部类型** `TapPoint`：`text / tapX / tapY / pageY / confidence`——**已优化的可点击坐标**，agent 直接用它点击。
- `CompositeTextRecognizer` 用装饰器模式把 N 个 `TextRecognizing` 后端结果**直接 concat（不做 IoU 去重）**，与 nuphus 的 IoU 去重做法不同。

### 3.2 YOLO 后端（CoreMLElementDetector）

- 用 `VNCoreMLRequest` + CoreML 模型，`imageCropAndScaleOption = .scaleFill`。
- **类别标签当作元素的 `text` 字段**（如单类输出 `"icon"`；多类输出 `"button"/"toggle"/"text_field"`）——"标签即语义"。
- **模型惰性加载 + 线程安全缓存**（`NSLock` + static cachedModel），一次进程加载。
- 坐标转换：Vision 归一化（左下原点）→ 窗口 point（左上原点），经 `contentBounds` 缩放适配"Larger"显示模式。
- 与你的 `yolo.ts` 对照：你的 OmniParser 单类 `icon`，`decodeYolo` 输出 `{x1,y1,x2,y2,conf}`（原图坐标）；mirroir 把 label 当 text、转成 tapY 中心点。**契约形态不同（框 vs 点击点），但"识别→坐标→给 agent"思路一致。**

### 3.3 OCR 后端（AppleVisionTextRecognizer）

- `VNRecognizeTextRequest`，可配置 recognitionLevel（fast/accurate）、语言、拼写纠正。
- **backingScale 由 image.width/windowWidth 推导**（X 轴可靠，因截图不横向越界）。
- "Larger 显示模式"缩放：`ContentBoundsDetector` 检测到显著黑边（任一轴 < 95%）才应用 content→window 缩放，避免圆角/灵动岛误算。

### 3.4 坐标智能优化（TapPointCalculator，项目可借鉴度最高）

三阶段管线（`computeTapPoints`）：
1. **groupIntoRows** — 按 textTopY 在 `rowTolerance` 内聚成行。
2. **classifyRows** — 判定"图标网格行"（3+ 短标签 + 均匀间距），算与上一行的 gap；捕捉底部 zone（tab bar）。
3. **applyOffsets** — **短标签（图标下的文字）向上偏移点击点**到图标中心（`iconOffset`），因为 Vision 只认到文字、认不到上面的图标本体。

**这是关键亮点**：它解决了"OCR 只看到标签文字、点标签点不到位"的痛点，用**启发式（行聚类 + 间距均匀性 + 底部 zone 判断 + 固定偏移）**把点击坐标"聪明"地对准图标/按钮。本项目 `screen_perceive` 的 OCR 只给文字 bbox，无此"标签→图标点击点"映射——**这块可直接借鉴到 screen_icons 或后续的"视觉记忆"**。

### 3.5 图标检测补充（IconDetector）

针对 **OCR 空洞区（tab bar / 工具栏）**的无文字图标：
- **列投影像素聚类**（柱状投影找实心图标）为主。
- **Vision saliency**（`VNGenerateObjectnessBasedSaliencyImageRequest`）兜底——抓轮廓图标（透明白底聚类容易漏）。
- **等间距插值补漏**：tab bar 检测到 2+ 图标且间距均匀 → 用中位间距补全其余图标。
- 合并去重 + 过滤靠近 OCR 的重复。

> 启发式较重，但解决的是**"纯图标没有文字"**的识别缺口——与 plan 59 的目标（YOLO 看图标）同源，提醒：图标检测不能只靠 YOLO，可能需图标聚类/saliency/OCR 空洞区定位配合。

### 3.6 AI 视觉模式（VisionScreenDescriber）

- 把截图发给内嵌的 `embacle`（Rust FFI，经已认证 CLI 路由，免 API key）做**语义识别**（card/tab/button 而非裸文字）。
- "Larger"模式先裁剪黑边、缩放后再送模型。
- 定位为 YOLO/OCR 的**增强替代**，不是必需（README 明确"YOLO 用于纯本地/CI；AI 视觉通常结果更丰富"）。

## 4. 输出与反馈闭环

- `describe_screen` 返回**结构化文本元素列表 + 带坐标网格的截图 base64**（`GridOverlay` 画 25pt 网格 + 坐标标签），供 AI 对照坐标直观定位。
- 元素带 `pageY`（滚动累积的页绝对坐标），支持"滚动收集全页元素"。

## 5. 对 my_tiny_agent 的参考意义

### 5.1 与本项目 plan 59 的对照

| 维度 | mirroir-mcp | my_tiny_agent（plan 59） | 对照 |
|------|-------------|-------------------------|------|
| YOLO 模型 | OmniParser v2.0 icon_detect（YOLOv8 单类 icon，640px，CoreML） | OmniParser icon_detect.onnx（80MB，onnxruntime-node CPU） | ✅ 同源模型 |
| 输出契约 | TapPoint（text + 点击中心坐标） | YoloBox `{x1,y1,x2,y2,conf}`（原图框） | ⚠️ 你给框、它给点击点 |
| 与 OCR 合并 | Composite 直接 concat，不做去重 | 目前 screen_icons 独立，未与 OCR 合并 | ⚠️ 可探索 |
| 阈值 | yoloConfidenceThreshold 默认 0.3 | decodeYolo 默认 0.25 | ✅ 参数可对照 |
| 标签语义 | 类别标签当 text | 单类 icon 无标签 | ⚠️ 换多类模型时可用 |
| 降级 | 无模型 → Vision-only 自动降级 | 无模型 → `{ok:false}` | ⚠️ mirroir 更顺滑 |

### 5.2 可直接借鉴的 3 点

1. **"标签→点击点"向上偏移启发式**（TapPointCalculator）：OCR 只认到图标下方文字、点不中图标本体的痛点，我项目 `screen_perceive` 同样存在。可在 `screen_icons` 或后续视觉记忆里实现"短标签 + 上方 gap → 点击点上移"。
2. **图标检测不能只靠 YOLO 一途**：mirroir 用"OCR 空洞区定位 + 像素聚类 + saliency + 等距补全"做补充。若 plan 59 之后想覆盖 tab bar/纯图标，需评估 YOLO 之外（或叠加）的图标聚类/显著性通道。
3. **坐标网格叠加截图**（GridOverlay）：把检测框坐标可视化到截图回给大脑，比纯数字坐标直观——可考虑给 `screen_icons` 加一个"检测框叠加图"返回（可选，防上下文膨胀，参考 `omit_screenshot`）。

### 5.3 不能照搬的

- **平台操作层**：mirroir 是 macOS/iPhone（CGEvent + CoreML + Vision），我项目 Windows/TS（Win32 FFI + onnxruntime）——操作与模型推理栈完全不同。
- **模型加载方式**：CoreML (`.mlmodelc` / VNCoreMLRequest) vs onnxruntime-node——我项目已用 onnx 线程，不换。
- **AI 视觉模式**：mirroir 依赖 embacle 内嵌（认证 CLI 路由），我项目明确"非多模态 / 本地 YOLO 够用"（plan 59 spec 已排除 VLM）。

### 5.4 对 plan 59 的间接建议

- `screen_icons` 现有 `{x1,y1,x2,y2,conf}` 输出已是对的（box 形态，供大脑/后续视觉记忆用 box 推空间关系——这正是 plan 59 埋的线）。
- 若未来要"直接可点击"，可在 screen_icons 之上加一个"框中心 → 点击点"的派生（与 TapPointCalculator 的向上偏移结合）。

## 6. 不能照搬/需谨慎的

- **iOS 布局启发式**（tab bar 底部 zone、home screen 图标 60-150pt gap、Large 显示模式黑边）针对苹果设备，我项目是**任意 Windows 桌面窗口+浏览器**，布局启发式需重新标定。
- **图标插值补漏有风险**：靠"等距补全"可能幻觉出实际不存在的图标，若用于精确操作需用置信度/区域约束兜底。

## 7. 参考

- 仓库: https://github.com/jfarcand/mirroir-mcp（本地: `D:/learn/agent/mirroir-mcp`）
- 关键文件: `Sources/mirroir-mcp/ScreenDescriber.swift`（编排）、`Sources/mirroir-mcp/CoreMLElementDetector.swift`（YOLO）、`Sources/mirroir-mcp/AppleVisionTextRecognizer.swift`（OCR）、`Sources/mirroir-mcp/IconDetector.swift`（图标补充）、`Sources/mirroir-mcp/CompositeTextRecognizer.swift`（合并）、`Sources/HelperLib/TapPointCalculator.swift`（坐标优化）、`docs/vision/` + README "Screen Intelligence" 节
