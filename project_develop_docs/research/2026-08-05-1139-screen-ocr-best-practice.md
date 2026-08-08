# 调研：屏幕 OCR / agentic GUI 文本获取最佳实践

> 创建日期: 2026-08-05 11:39
> 场景: 为 mypi screen-mcp（Windows 桌面 agent 屏幕感知层）调研屏幕 OCR 与 agentic GUI 文本获取领域的最新最佳实践，指导模型选型与架构调整
> 来源:
> - PaddleOCR 仓库: https://github.com/PaddlePaddle/PaddleOCR（releases / README / issues）
> - PaddleX 仓库: https://github.com/PaddlePaddle/PaddleX
> - RapidOCR: https://github.com/RapidAI/RapidOCR（SWHL 独立评测博客 2026-06-18）
> - OmniParser: https://github.com/microsoft/OmniParser（MSR V2 博客 / V1 论文 arXiv:2408.00203）
> - UI-TARS: https://github.com/bytedance/UI-TARS（论文 arXiv:2501.12326）
> - AgentS: https://github.com/simular-ai/AgentS（论文 arXiv:2410.08164）
> - WindowsAgentArena/Navi: https://github.com/microsoft/WindowsAgentArena（论文 arXiv:2409.08264）
> - UFO: https://github.com/microsoft/UFO（论文 arXiv:2402.07939）
> - OSWorld: https://github.com/xlang-ai/OSWorld（论文 arXiv:2404.07972）
> - ScreenAgent: https://github.com/niuzaisheng/ScreenAgent（论文 arXiv:2402.07945）
> - OpenAdapt: https://github.com/OpenAdaptAI/OpenAdapt
> - browser-use: https://github.com/browser-use/browser-use
> - Windows OCR 官方文档: https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr
> - Windows AI Text Recognition API: https://learn.microsoft.com/en-us/windows/ai/apis/text-recognition
> - Text-Grab: https://github.com/TheJoeFin/Text-Grab
> - PowerToys 源码: https://github.com/microsoft/PowerToys（PowerOCR / AdvancedPaste）
> - Umi-OCR: https://github.com/hiroi-sora/Umi-OCR
> - Surya: https://github.com/datalab-to/surya
> - docTR: https://github.com/mindee/doctr
> - Tesseract: https://github.com/tesseract-ocr/tesseract

## 核心发现（一句话）

**屏幕文本获取领域没有"纯 OCR 最优解"，主流是"结构化感知层（OCR + accessibility tree/UIA 双通道）+ VLM 决策"的混合架构；OCR 引擎层面，PP-OCRv6 已发布（v6_small 是当前社区默认），委托方 v6_small 中文乱码高度疑似集成配置问题（词典/预处理不匹配）而非模型退化。**

## 与 mypi 的相关性

**能借鉴**：① PP-OCRv6 是明确的升级路径（ONNX 走 RapidOCR 打包版，省去自转坑）；② agentic GUI 已验证"UIA 树保结构 + OCR 兜底补漏"互补（Navi 实验：UIA 标记让 OmniParser 方案 +57%），screen-mcp 应加 accessibility 通道；③ Windows OCR 增强三板斧（放大到理想字高 / 反色对比度两路 / CJK 拆字后处理）都是可直接落地的代码级实践。

**不能照搬**：UI-TARS/OmniParser 类 VLM 方案需 GPU 且与 screen-mcp 的"CPU only、离线"约束冲突，只能作为输出格式（Set-of-Mark 结构化文本）参考；Surya（CPU 不现实）、docTR（无中文）、EasyOCR（停滞）均不纳入。

---

## 一、调研结论摘要（5 条）

1. **PaddleOCR 已发布 PP-OCRv6**（PaddleOCR v3.7.0 / PaddleX v3.7.0，2026-06-11 同日发布），三档 tiny(1.5M) / small(7.7M) / medium(34.5M)。RapidOCR ≥3.9.0（2026-06-17）已跟进，**默认配置即 det/rec 用 v6 small**——社区对"通用默认"的当前选择。委托方 v6_small 中文乱码最可能的根因是**词典不匹配**：v6 rec 输出 18710 类、用全新 `ppocrv6_dict.txt`（v4/v5 约 6623 类），沿用旧词典解码会整体错位（推断，待委托方用正确 dict 复测）。

2. **agentic GUI 的主流不是纯 OCR**：感知层用"accessibility tree / UIA + OCR 补漏"（AgentS、Navi、UFO），或"检测 + OCR + VLM 描述"（OmniParser），或纯 VLM 看图（UI-TARS、ScreenAgent）。browser-use 用 DOM/可访问性树为主。**"先结构化提取（OCR/树），再让 VLM 只做决策/grounding"是 2024-2026 最成熟的混合路线**，OCR 在其中是"文本兜底通道"而非唯一来源。

3. **Windows 平台 OCR 增强已有生产级实践**（Text-Grab / PowerToys 同源）：放大到理想字高（40px）再识别、深色主题反色/对比度增强、CJK 拆字后处理合并（正则）。Windows.Media.Ocr 的"中文拆字"是既定行为而非 bug，有现成后处理方案。

4. **"Win OCR + PaddleOCR 投票融合"没有公开高 star 先例**——公开实践只有引擎切换/串行兜底（Umi-OCR 在 PaddleOCR-json/RapidOCR-json 间插件式切换；Text-Grab 四通道按优先级切换）。委托方现有的"双通道 + IoU 区域择优"已比公开实践细，属自研工程，方向正确但可补一个低成本增强：对同一区域跑"原图 + 反色/增强"两路再择优。

5. **不需要引入新 OCR 引擎**：Surya（CPU 约 9s/页，不可行）、docTR（无中文预训练）、EasyOCR（2024-09 后停滞）都不适合；社区截图 OCR 事实标准就是 PaddleOCR/RapidOCR 系（Umi-OCR 46.4k★ 等）。唯一可选的轻量补充是 tesseract.js（wasm 纯 JS 兜底，非必需）。

---

## 二、PaddleOCR 最新版本与中文屏幕最佳实践

### 2.1 版本现状（截至 2026-08-05）

| 版本 | 日期 | 关键内容 |
|---|---|---|
| **v3.7.0（最新稳定）** | 2026-06-11 | **发布 PP-OCRv6**（tiny/small/medium 三档） |
| v3.6.0 | 2026-05-28 | PaddleOCR-VL-1.6 文档解析方案 |
| v3.5.0 | 2026-04-21 | 支持 Transformers 推理后端、PaddleOCR.js |
| v3.0.0 | 2025-05-20 | **发布 PP-OCRv5**；宣称较 v4 整体识别精度 +13 个百分点 |

来源：[PaddleOCR releases](https://github.com/PaddlePaddle/PaddleOCR/releases)、[PaddleX releases](https://github.com/PaddlePaddle/PaddleX/releases)

**PaddleOCR 与 PaddleX 的关系**（官方文档 [paddleocr_and_paddlex.md](https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version3.x/paddleocr_and_paddlex.md)）：没有"PaddleOCR 进入维护模式"的说法，PaddleOCR 仍是独立活跃入口；PaddleOCR 3.x 的推理部署底层全部复用 PaddleX，安装 paddleocr 时 PaddleX 作为依赖装入。版本对应 `PaddleOCR 3.7.x ↔ PaddleX >=3.7.0,<3.8.0`。二者是"同一套产线/模型的两个入口"，模型名、配置、推理引擎互通。

### 2.2 模型与准确率（含"官方数字冲突"的澄清）

- **PP-OCRv5**（官方 OCR 产线教程 [benchmark](https://www.paddleocr.ai/latest/version3.x/pipeline_usage/OCR.html)）：`PP-OCRv5_server_rec` 中文 Avg Accuracy **86.38%**（81MB）、`PP-OCRv5_mobile_rec` **81.29%**（16MB）、det Hmean server 83.8 / mobile 79.0。
- **PP-OCRv6**：官方文档表格 v6_medium_rec **83.2%**、small_rec **81.3%**、tiny_rec **73.5%**——表面低于 v5_server_rec，但官方明确注释"v6 基于内部多场景评估集，v5/v4 基于通用评估集，**指标不可直接对比**"。
- **release 宣称**：v6 medium 相比 v5_server 检测 +4.6%、**识别 +5.1%**（[v3.7.0 release](https://github.com/PaddlePaddle/PaddleOCR/releases/tag/v3.7.0)）。
- **第三方独立评测**（RapidOCR 作者 SWHL 博客 [2026-06-18](https://rapidai.github.io/RapidOCRDocs/latest/blog/2026/06/18/rapidocr-%E9%9B%86%E6%88%90-pp-ocrv6-rec-%E6%A8%A1%E5%9E%8B%E8%AE%B0%E5%BD%95/)）：自建测试集（卡证 82 + 文档 75 + 自然场景 55）上 ONNX Runtime 实测 v6_small_rec **ExactMatch 0.8419 / CharMatch 0.9515**、v6_medium_rec 0.8613/0.9491，均高于 v5_server_rec（0.8129/0.9431）与 v4_server_rec（0.7968/0.9381）。

→ 结论：release 与独立评测一致支持 "v6 > v5"；官方文档表格数字表面相反仅因评估集口径不同。**委托方实测 v6_small 全乱码 ≠ 模型退化**——SWHL ONNX 版 CharMatch 95.15%，RapidOCR 默认配置就是 v6 small 且被广泛使用。

### 2.3 委托方 v6_small 乱码的根因排查（最重要的一节）

按嫌疑从大到小（每条都有公开证据）：

1. **词典不匹配（最大嫌疑）**：v6 rec 输出维度 **18710 类**（[issue #18190](https://github.com/PaddlePaddle/PaddleOCR/issues/18190) 权重 `linear_8.w: 192x18710`），用全新词典 `ppocrv6_dict.txt`（tiny 用 `ppocrv6_tiny_dict.txt`，[#18254](https://github.com/PaddlePaddle/PaddleOCR/issues/18254) 证明 v6 词典不含越南语声调字符，是全新词典）。v4/v5 约 6623 类。**沿用 v4/v5 词典解码 v6 输出 → CTC 索引整体错位 → 全乱码**（推断，待复测验证）。
2. **预处理不匹配**：PP-OCR rec 官方归一化是 **mean/std = 0.5/0.5/0.5**。有用户用 ImageNet 的 mean/std（0.406/0.456/0.485）跑 v5/v6 导致"清晰文本完全识别不出"（[#18218](https://github.com/PaddlePaddle/PaddleOCR/issues/18218)）。
3. **多头解码器**：v6 rec 是多头（CTC + NRTR）解码，官方 inference.yml 里 `MultiLabelEncode(gtc_encode: NRTRLabelEncode)` + `CTCLabelDecode`。ONNX 部署若取错输出分支或后处理不对也会乱（推断，待验证）。
4. **ONNX 转换版本**：v6 转 ONNX 需 paddle2onnx 2.1.0 + paddlex 3.7.1（官方预训练模型可成功转换，opset 11；微调自定义词典模型暂不支持，[#18190](https://github.com/PaddlePaddle/PaddleOCR/issues/18190)）。RapidOCR 侧有 [#701](https://github.com/RapidAI/RapidOCR/issues/701)：同一证书图 paddle 正确（"颁证日期"）而 onnx 个别错字（"顾证日期"）——**是少量错字，不是全乱码**。

**建议动作**：从 RapidOCR 的 ModelScope/HF 仓库直接拿**已打包 dict 的 v6 ONNX**（SWHL 把 `ppocrv6_dict.txt` 以 metadata（key=`character`）写进 ONNX 文件本身，规避 dict 分发错位），替换自转版本，即可大概率修复乱码并复测。

### 2.4 屏幕 UI 文本 / 低分辨率小字

- 官方没有"桌面截图 OCR"专门文档；v3.7.0 release 宣称 v6"专业场景增强：**数码显示屏、点阵字符、工业字符**"——与屏幕文本方向一致。
- 官方 v3.0.1 做过针对小尺寸文本的默认参数调整：PP-OCRv5 默认 det 改 server、`limit_side_len` 736→64（[release](https://github.com/PaddlePaddle/PaddleOCR/releases)）——小尺寸文本配小 limit_side_len 是官方认可方向。
- 未检索到官方/社区的"中文屏幕 UI 文本"专项 benchmark。屏幕短文本、印刷体、小字场景下，按官方口径 **v6_small 已够用**（RapidOCR 默认选择），**v6_medium 精度更高**（官方 release 口径综合最优）。

### 2.5 PP-Structure / 版面分析对屏幕场景：无用

PP-StructureV3 的版面模型（PP-DocLayout / SLANet 等）类别为 title/text/table/figure/formula/seal 等**文档版面**（[官方文档](https://www.paddleocr.ai/latest/version3.x/pipeline_usage/PP-StructureV3.html)），**不含按钮/输入框/菜单等 UI 控件**。未检索到"版面分析用于 GUI 自动化"的成熟公开实践。屏幕场景若需要"这是按钮/输入框"的语义，应走 OmniParser 类图标/交互元素检测，或直接 Windows Accessibility/UIA（不在 PaddleOCR 能力内）。**结论：不投入。**

### 2.6 ONNX 部署

- 官方不直接分发 ONNX 成品，用 PaddleX 的 paddle2onnx 插件转换（[Obtaining ONNX Models 文档](https://paddlepaddle.github.io/PaddleOCR/latest/en/version3.x/inference_deployment/others/obtaining_onnx_models.html)）；PaddleOCR CLI 支持 `--engine onnxruntime` 直接跑。
- **RapidOCR 是 onnxruntime 跑 PP-OCR 的成熟事实标准**：v5（rapidocr≥3.0）、v6（rapidocr≥3.9.0，2026-06-17；3.9.2 于 2026-07-21 加 tensorrt 后端），多后端（onnxruntime/openvino/paddle/torch/mnn/tensorrt）。**RapidOCR 无官方 npm 包**（官方端口 C++/Java/C#/Web；npm 有社区封装 `@anohanafes/aocr`（消费 PP-OCRv4/v5 onnx）、`client-side-ocr`、`rapidocrjson`（Node 调 RapidOCR-json C++ 可执行））——JS 集成层需自研，但有先例可抄。

---

## 三、agentic GUI 项目的屏幕文本方案对比表

> 注：本表中此前流传的部分 arXiv 编号有误，均已按实际核对：OmniParser V2 无独立论文（V1 论文 arXiv:2408.00203）；ScreenAgent=2402.07945；AgentS=2410.08164；WindowsAgentArena=2409.08264。

| 项目 | 拿屏幕文本主要靠什么 | OCR 用哪个 | 可引用数字 | 来源 |
|---|---|---|---|---|
| **UI-TARS**（字节） | **纯 VLM 直接看图**（"solely perceives the screenshots as input"），推理零 OCR；训练数据用解析工具抽 bbox/文本元数据 | 无 | ScreenSpot Pro grounding：UI-TARS-72B **38.1**；OSWorld 24.6/50 步 | [arXiv:2501.12326](https://arxiv.org/abs/2501.12326) |
| **OmniParser**（微软） | **混合**：YOLOv9-E 图标检测 + OCR 文本 + Florence-2 图标描述 → 结构化元素列表给 LLM | master 默认 **EasyOCR**（`check_ocr_box(..., use_paddleocr=False)`，保留 PaddleOCR 开关；V1 时代默认 PaddleOCR，切换时点待验证） | OmniParser+GPT-4o：ScreenSpot Pro **39.6**（GPT-4o 原生 0.8）；V2 延迟 -60%（icon caption 图缩小） | [GitHub](https://github.com/microsoft/OmniParser)、[util/omniparser.py](https://raw.githubusercontent.com/microsoft/OmniParser/master/util/omniparser.py)、[V1 论文](https://arxiv.org/abs/2408.00203)、[MSR V2 博客](https://www.microsoft.com/en-us/research/articles/omniparser-v2-turning-any-llm-into-a-computer-use-agent/) |
| **OSWorld**（环境） | 环境提供 screenshot + **accessibility tree** + terminal；agent 自选方式 | 环境无 OCR | 论文期最佳模型 12.24%（人类 72.36%） | [arXiv:2404.07972](https://arxiv.org/abs/2404.07972) |
| **ScreenAgent** | 纯截图 VLM（VNC 截图 → GPT-4V/CogAgent，坐标点击） | 无 | — | [arXiv:2402.07945](https://arxiv.org/abs/2402.07945) |
| **OpenAdapt** | 截图 + OS accessibility API 窗口状态；replay 策略 OCR 提取文本 + SAM 分割 SoM + GPT-4V 决策 | legacy 代码 = **RapidOCR**（PaddleOCR 系 ONNX）；"多引擎融合+视觉打分"未在代码/文档中找到（待验证） | 无公开 OCR 对比表 | [legacy README](https://github.com/OpenAdaptAI/OpenAdapt/blob/main/legacy/README.md) |
| **browser-use** | **DOM / 可访问性树为主**（`<browser_state>` 带索引 XML 交互元素树），截图（`<browser_vision>`）仅可选辅助 | 无 | — | [system_prompt.md](https://raw.githubusercontent.com/browser-use/browser-use/main/browser_use/agent/system_prompts/system_prompt.md) |
| **AgentS**（Simular） | **混合**：截图 + accessibility tree 双输入，**OCR 文本块经 IoU 匹配补进可访问性树** | **PaddleOCR**（论文明说 "We use the PaddleOCR toolkit"） | OSWorld **20.58%**（GPT-4o 基线 11.21%）；WAA 18.2% | [arXiv:2410.08164](https://arxiv.org/abs/2410.08164) |
| **UFO / UFO²**（微软） | **Windows 原生 UIA**（UIA/Win32/WinCOM）+ 可选视觉：Visual + UIA 混合检测 | 不用 OCR（视觉模式 VLM 直接读图） | — | [GitHub](https://github.com/microsoft/UFO)、[arXiv:2402.07939](https://arxiv.org/abs/2402.07939) |
| **WindowsAgentArena / Navi** | **UIA 树（pywinauto）+ 像素级检测器 → Set-of-Mark 标注图**；OCR 是 SoM 来源之一 | 评测过 Pytesseract、OneOCR（微软内部）、OmniParser 三种 | 最优 UIA+OmniParser+GPT-4V-1106 = **19.5%**（人类 74.5%）；**叠加 UIA 标记让 OmniParser 提升 +57%** | [arXiv:2409.08264](https://arxiv.org/abs/2409.08264) |
| SeeClick | 纯截图 grounding | 无 | ScreenSpot benchmark 创建者 | [arXiv:2401.10935](https://arxiv.org/abs/2401.10935) |
| ShowUI / Aria-UI | 纯视觉 Vision-Language-Action 模型 | 无 | — | [ShowUI](https://github.com/showlab/ShowUI)、[Aria-UI arXiv:2412.16256](https://arxiv.org/abs/2412.16256) |

### 关键结论（对本调研）

- **没有主流项目把 OCR 当唯一文本来源**。三类路线：① 树优先（browser-use 用 DOM；UFO/Navi/AgentS 用 UIA/accessibility tree）；② 混合感知层（OmniParser 检测+OCR+VLM 描述；AgentS 用 OCR 补树）；③ 纯 VLM 看图（UI-TARS/ScreenAgent）。
- **"OCR + 树"互补有量化证据**：Navi 消融显示 UIA 标记让 OmniParser 方案 +57%（[arXiv:2409.08264](https://arxiv.org/abs/2409.08264)）。AgentS 的"PaddleOCR 文本块 IoU 匹配补进 a11y 树"是 OCR 兜底的教科书实现。
- **OCR 引擎级准确率对比数据几乎没有公开**——这些项目报的是 grounding/任务成功率，不是纯 OCR 准确率。OmniParser 的 icon/text 检测指标在 V1 论文（[arXiv:2408.00203](https://arxiv.org/abs/2408.00203)）有实验表，本文档未核到具体数字（待验证）。
- Windows 上用 UIA 的：UFO、Navi、AgentS、OSWorld 环境、OpenAdapt。不用 OCR 系：OmniParser、UI-TARS、ScreenAgent、SeeClick/ShowUI/Aria-UI（纯视觉）。

---

## 四、Windows OCR 增强技巧

### 4.1 Windows.Media.Ocr 已知限制（有实据的）

| 限制 | 事实 | 来源 |
|---|---|---|
| 包身份 | 仅支持带 package identity 的桌面应用（MSIX）；Win32 需 WinRT 桥接 | [OcrEngine 文档](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr) |
| 图像尺寸 | `MaxImageDimension` 必须**运行时读取**，超限报错；社区共识 Win10 为 2600（Win11 具体值待验证）。正确姿势：运行时读取 + 等比缩放到上限 | [官方示例 OcrFileImage.xaml.cs](https://raw.githubusercontent.com/microsoft/Windows-universal-samples/main/Samples/OCR/cs/OcrFileImage.xaml.cs) |
| 语言 | **单引擎单语言**（`RecognizerLanguage`）；多语言需建多个引擎并行/串行合并 | [OcrEngine 文档](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine) |
| 语言包 | 识别语言由系统 `Language.OCR*` 能力包决定（`C:\Windows\OCR`），未装不可用 | [PowerToys Text Extractor 文档](https://learn.microsoft.com/en-us/windows/powertoys/text-extractor) |
| 竖排 | 仅中文繁体（zh-Hant）和日文支持竖排检测 | [官方示例](https://raw.githubusercontent.com/microsoft/Windows-universal-samples/main/Samples/OCR/cs/OcrFileImage.xaml.cs) |
| 中文拆字 | **既定行为**：CJK 字符间无空格，Windows OCR 把每个字符当独立 word 输出并加空格（Text-Grab issue #191 明确） | [Text-Grab #191](https://github.com/TheJoeFin/Text-Grab/issues/191) |

### 4.2 增强技巧清单（生产级代码实践，可直接落地方案）

1. **放大到"理想字高"再识别**（Text-Grab 生产代码）：`scale = 40px（理想行高）/ 平均 word 框高`；无文本默认 1.5x；放大后超 `MaxImageDimension` 则 clamp。对"小字/低分辨率"痛点最有效。[Text-Grab OcrUtilities.cs（`GetIdealScaleFactorForOcrResult`）](https://raw.githubusercontent.com/TheJoeFin/Text-Grab/main/Text-Grab/Utilities/OcrUtilities.cs)
2. **对比度增强**：Windows.Media.Ocr.Cli README 原话——"有时图片很清晰但不调高对比度什么都识别不出"（其 CLI 提供 `-c` 对比参数）。[Windows.Media.Ocr.Cli](https://github.com/zh-h/Windows.Media.Ocr.Cli)
3. **反色（深色主题白字）**：Tesseract 4.x 明确"白字黑底必须反色"（[ImproveQuality](https://tesseract-ocr.github.io/tessdoc/ImproveQuality)）；SO 实证黑底白字不处理 → 乱码（[SO:54261958](https://stackoverflow.com/questions/54261958)）。Windows OCR 无官方数据，社区经验一致。
4. **CJK 拆字后处理合并**（照抄 Text-Grab/PowerToys 的正则，`isSpaceJoiningOCRLang` 逻辑）：CJK 单字符 word 无空格拼接、英数之间保留空格。正则 `(^[\p{L}-[\p{Lo}]]|\p{Nd}$)|.{2,}`。[Text-Grab OcrUtilities.cs](https://raw.githubusercontent.com/TheJoeFin/Text-Grab/main/Text-Grab/Utilities/OcrUtilities.cs)、[PowerToys OcrExtensions.cs](https://raw.githubusercontent.com/microsoft/PowerToys/main/src/modules/PowerOCR/PowerOCR/Helpers/OcrExtensions.cs)
5. **分区域识别 / 忽略区域**：Umi-OCR 的"忽略区域"（排除水印/固定干扰）+ 边长限制。[Umi-OCR](https://github.com/hiroi-sora/Umi-OCR)
6. **语言排序**：按 `GlobalizationPreferences.Languages` 顺序从 `AvailableRecognizerLanguages` 取第一个匹配建引擎。[PowerToys OcrHelpers.cs](https://raw.githubusercontent.com/microsoft/PowerToys/main/src/modules/AdvancedPaste/AdvancedPaste/Helpers/OcrHelpers.cs)
7. **通用预处理**（Tesseract 清单，WinOCR 同样适用）：≥300 DPI 重采样、二值化（Otsu/Sauvola）、去噪、deskew、加 ~10px 边框、去 alpha 通道。[ImproveQuality](https://tesseract-ocr.github.io/tessdoc/ImproveQuality)

### 4.3 Windows 原生 OCR 的其他途径（补充对比）

| 途径 | 引擎 | 备注 |
|---|---|---|
| PowerToys Text Extractor / 新 PowerOCR | Windows.Media.Ocr（官方明示基于 Text-Grab） | 同引擎 + CJK 合并逻辑 |
| PowerToys Advanced Paste 图转文 | Windows.Media.Ocr | 语言按用户偏好排序 |
| Windows 11 Recall | 微软自研设备端 OCR（词级 bbox + NER + 语义索引） | 仅 Copilot+ PC；未公开 API，模型细节待验证 |
| **新 Windows AI Text Recognition API**（`Microsoft.Windows.AI.Imaging.TextRecognizer`） | NPU 端侧模型 | 官方宣称**比 legacy Windows.Media.Ocr 更快更准**；返回词级置信度 `MatchConfidence` + 多边形 bbox（可直接做择优阈值）；**仅 Copilot+ PC（NPU 必需）** |
| 微软 ONNX 中文 OCR | 无 | 事实标准是 RapidOCR（Paddle 模型转 ONNX，模型版权归百度，Apache-2.0） |

来源：[Windows AI Text Recognition 文档](https://learn.microsoft.com/en-us/windows/ai/apis/text-recognition)、[Text Extractor 文档](https://learn.microsoft.com/en-us/windows/powertoys/text-extractor)、[Recall 文档](https://learn.microsoft.com/en-us/windows/ai/apis/recall)

---

## 五、双引擎融合实践

- **未找到高 star 的 "Win OCR + PaddleOCR 投票融合" 公开项目**——公开实践集中在"引擎切换/串行兜底"，而非投票：
  - [Umi-OCR](https://github.com/hiroi-sora/Umi-OCR)（46.4k★，截屏 OCR 标杆）：PaddleOCR-json / RapidOCR-json 插件式切换（同属 PP-OCR 家族），无跨引擎投票。
  - [ocr_fusion](https://github.com/DaiHaoguang3151/ocr_fusion)（4★）：EasyOCR/Tesseract/PaddleOCR/TrOCR/GOT 融合，参考价值低。
  - [babata-superocr](https://github.com/meta-evo-creator/babata-superocr)（1★）：PaddleOCR + RapidOCR 双引擎自动路由。
- **Text-Grab 的四通道策略**（最接近的成熟实践）：`WinAI`（Copilot+ PC 默认优先，NPU，多语言免语言包）> `WinRT OCR`（非 Copilot+ 默认）> `Tesseract`（手动可选）> `Direct Text/UI Automation`（原生 UI 元素直读，零 OCR）。是**按优先级切换**不是投票。[Text-Grab README](https://github.com/TheJoeFin/Text-Grab)
- **微信/QQ OCR**：微信内置本地 OCR 服务（腾讯自研，本地推理），开源调用工具 [wechat_ocr](https://github.com/kanadeblisst00/wechat_ocr)（495★）；QQ OCR 引擎细节未公开（待验证）。与 Windows OCR 无关。
- **Windows.Media.Ocr vs PaddleOCR 的公开定量对比：不存在**（唯一可引用的中文对比是委托方自己的实测：win OCR 字对率 ~90%+ vs Paddle PP-OCRv4 85-95%）。
- **结论**：委托方的"双通道 + IoU 区域择优 + 置信度阈值"已超过所有公开实践，属自研工程。值得补的公开实践级增强：① 对同一区域跑"原图 + 反色/对比度增强"两路择优（与双通道框架同构，成本最低）；② 加 UIA/accessibility 第三通道（结构信息，与 OCR 互补，见下节）。

---

## 六、对 mypi screen-mcp 的具体建议

### 6.1 模型选型（按优先级）

1. **修复 v6 乱码，而不是放弃 v6**：从 RapidOCR 拿已打包 dict 的 PP-OCRv6 ONNX（ModelScope/HF，dict 写入 ONNX metadata key=`character`），替换自转 v4。预计直接解决乱码（待复测确认根因）。这是当前收益最大的一步。
2. **升级到 PP-OCRv6_small（默认）或 medium（精度优先）**：RapidOCR 默认即 v6 small det+rec，SWHL 评测 CharMatch 95.15%；medium 官方口径综合最优（34.5M）。CPU 上两者都可行（onnxruntime-node）。若升级后有退化，先查三件事：dict（必须 `ppocrv6_dict.txt`）、预处理（mean/std=0.5/0.5/0.5）、CTC 输出分支。
3. **保留 PP-OCRv4_server_det 作为回退基线**：实测 85-95% 且已验证可用；v6 线上稳定后再切换。
4. **不引入新引擎**：Surya（CPU ~9s/页，且专为文档设计）、docTR（无中文）、EasyOCR（停滞）均排除；tesseract.js（wasm 纯 JS）仅作可选第三 OCR 兜底，非必需。
5. **PP-Structure 版面分析：明确不投入**（不含 UI 控件类别，屏幕无用）。

### 6.2 架构调整建议

```mermaid
flowchart TD
    A[截图] --> B{预处理}
    B -->|原图| C1[PaddleOCR v6<br/>det+rec]
    B -->|放大/反色/对比度增强| C2[Windows.Media.Ocr<br/>按40px理想字高放大]
    A --> D[UIA 通道<br/>控件名/角色/bbox]
    C1 --> E[后处理<br/>置信度阈值/CJK合并]
    C2 --> E
    D --> F[融合<br/>IoU 区域择优 + UIA 优先]
    E --> F
    F --> G[结构化输出<br/>Set-of-Mark 风格元素列表]
    G --> H[agent 决策]
```

1. **加 accessibility（UIA）第三通道**（最高价值架构调整）：Navi 实验证明 UIA 标记让 OmniParser +57%；AgentS 用 OCR IoU 补树。屏幕 UI 的控件名/角色/位置是**结构化事实**（菜单、按钮、输入框），OCR 拿不到这个语义。mypi 是 TS，可调研 Windows UIAutomation 的 Node 接入（原生 UIA 经 C++/FFI 桥或子进程），把 UIA 元素作为优先通道、OCR 文本块 IoU 匹配补漏——**与 AgentS 同构**。这条建议验证了 2026-08-05-0838 调研里"computer-use 是独立价值轨道"的判断。
2. **OCR 内部先做"原图 + 增强图"两路择优，再谈跨引擎**：对同一区域跑"原图 + 反色/对比度增强"两路，按文本长度/置信度择优——与现有双通道框架同构，成本最低，直接覆盖深色主题 UI。
3. **win OCR 通道补两个后处理**：① CJK 拆字合并正则（照抄 Text-Grab/PowerToys，`(^[\p{L}-[\p{Lo}]]|\p{Nd}$)|.{2,}`）——这是字对率 90% 之上继续提升的最便宜手段；② 放大到理想字高（40px）再识别。
4. **输出契约对齐主流**：产出"Set-of-Mark 风格结构化元素列表"（Text Box ID + bbox + 文本 + 置信度），供 agent 直接决策，而非裸文本——对齐 OmniParser/AgentS 的输出形态。
5. **为 Copilot+ PC 留适配层**：新 `Windows.AI.Imaging.TextRecognizer`（NPU，官方宣称更快更准，返回词级 `MatchConfidence` + 多边形 bbox，可直接替换现有置信度择优逻辑）。当前 mpi 架构里把 OCR 引擎做成可插拔接口，未来切 NPU 零成本。

### 6.3 验证计划（对应 6.1/6.2 的落地步骤）

1. 用 RapidOCR 打包的 v6 ONNX + 正确 dict 复测中文截图 → 确认乱码根因（预期：消失）。
2. 在 VSCode 真实窗口上重跑委托方既有评测（win OCR vs Paddle v6_small/medium），拿新基线。
3. 对比"原图 vs 放大"、"原图 vs 反色"两路择优在深色主题（如 VSCode Dark+）上的提升。
4. 评估 UIA 通道可行性：`pywinauto`（Navi/OSWorld 用）是 Python；TS 侧需找 Node UIAutomation 桥（待调研选型）。

### 6.4 待验证清单

- 委托方 v6_small 乱码的具体根因（dict/预处理/解码）——需用正确 dict 实测确认
- Win11 `MaxImageDimension` 具体数值（社区共识 Win10 2600）
- OmniParser V1 默认引擎从 PaddleOCR 切到 EasyOCR 的时点
- Node 侧 Windows UIAutomation 接入的成熟方案
- 新 Windows AI TextRecognizer 在非 Copilot+ 机器的可用性（文档明示仅 Copilot+）
