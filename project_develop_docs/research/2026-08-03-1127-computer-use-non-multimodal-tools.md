# Computer Use 研究报告：非多模态工具如何解决"agent 执行随机性"痛点

> 创建日期: 2026-08-03 11:27
> 场景: mypi 的 computer_use 能力（UIA/Windows-MCP）实测中暴露痛点——agent 模型非多模态、computer_use 训练语料少，直接让 agent 编排多步 GUI 操作（切窗口/激活 accessibility/打开预览/截图/抓取）执行随机性大（偶发卡顿、不知道执行什么命令）。skill 文档（告诉 agent 怎么做）约束不够，需要**约束性更强的程序性接口**。研究不依赖多模态的 computer use 工具，彻底搞懂它们怎么解决这个痛点，为 mypi 的 computer_use 程序化（CLI 化）提供依据。

> 前置研究: `2026-08-03-0856-computer-use-best-practices.md`（框架怎么接入 computer_use——架构层）；本报告聚焦**工具层**——非多模态工具怎么约束调用方自由度。

> 方法: 子 agent 源码取证（uiautomation/pywinauto/browser-use/UI-TARS）+ 本地实测（Windows OCR 引擎 + Windows-MCP label 机制）

## 核心结论（一句话）

**非多模态 computer use 工具的通用范式是"三层降维"：把无限屏幕像素收敛成结构化文本通道（UIA 树/DOM/OCR 词条表）→ 元素可寻址（Name/index/文本）→ 操作收敛成封闭原语 + schema 强制（模型只做"选择 + 填参"，语法外输出被程序拒绝）。对 mypi：把"校验某文件 mermaid 渲染"的多步闭环封装成单一程序接口（CLI），agent 只声明意图，编排自由度归零。**

---

## 1. 痛点复盘（mypi 实测暴露）

| 痛点 | 实测证据 |
|------|---------|
| **agent 非多模态** | UIA 文本通道可用（`Parse error on line 3` 可读），但 VS Code accessibility 未激活时读不到内容——UIA 通道有死锁场景 |
| **语料少、边界覆盖不足** | skill 文档写了闭环步骤，但 agent 执行时仍随机：App switch 模糊匹配切错窗口、Type 签名变了（需 loc/label）、Ctrl+Alt+F1 激活 accessibility 未生效、Windows-MCP 工具调用偶发 60s 超时 |
| **skill（文档）约束不够** | skill 靠 agent 自觉读取执行；步骤一多（切窗口→打开→激活→预览→抓取），任何一步随机失败就整串失败 |

**结论**：告诉 agent"怎么做"不够，要给 agent"一个命令完成"——编排逻辑进程序，不进 agent 上下文。

## 2. 工具取证（5 个非多模态方案的接口设计）

### 2.1 uiautomation（Python-UIAutomation-for-Windows）

- **定位**：Windows UIA 的 Python 包装，UI 暴露为可编程控件树
- **关键机制**：**链式按名寻址，全程零坐标零句柄**——`WindowControl(Name='window2').Control(Name='2-4').EditControl(Name='myedit2').SendKeys('hi')`；操作封装为控件模式（Control Pattern），能做啥由控件暴露的 pattern 决定；惰性查找 + 10s 超时重试
- **可借鉴**：把"找元素"降维成**按语义属性声明**（name/type/automationId），坐标与句柄解析下沉库内部——调用方只回答"找什么"，不回答"在哪"

### 2.2 pywinauto

- **定位**：Windows GUI 自动化（Win32 + UIA 双 backend）
- **关键机制**：**控件标识符即寻址路径**——`app.UntitledNotepad.menu_select("Help->About Notepad")`；`print_control_identifiers()` 把整棵树输出为**可编程访问路径文本**；backend 抽象，调用方不感知底层机制
- **可借鉴**：控件树可扁平化成"命名路径文本"，agent 感知的是自然语言式标识符，天然适合非多模态模型消费

### 2.3 browser-use（浏览器事实标准）

- **定位**：浏览器操作事实标准；核心抽象 = **DOM→结构化文本** + **封闭动作注册表**
- **关键机制**：
  - **交互元素筛选编号**：前端注入 JS，只给可交互元素分配 `highlightIndex`，序列化成带编号的 markdown 文本 + `selector_map`（index→节点）
  - **动作参数语义化**：`ClickElementAction(index: int)`、`InputTextAction(index, text)`——pydantic schema 强约束，参数是语义字段而非裸坐标
  - **schema 强校验**：`ActionModel` 设 `extra='forbid'`——字段越界直接报错，模型没有自由发挥空间
- **可借鉴**：① 可交互元素筛出来编号，模型只做"选择 index"；② 动作集封闭注册表 + schema 校验，语法外输出被程序拒绝

### 2.4 UI-TARS 的 GIL（GUI Interaction Language）

- **定位**：把 agent 的屏幕操作统一成**受限脚本语法**，配严格解析器强制校验
- **关键机制**：动作空间是白名单原语集（`click/drag/hotkey/type/scroll` 共 5 个）；输出格式固定 `Thought: ...\nAction: click(point='...')`；解析层用 `ast.parse` **强制必须是 `ast.Call` 函数调用、参数必须是常量**，非法输出直接拒绝
- **可借鉴**：即使底层必须走坐标（多模态模型），也用"受限 DSL + 语法强制"锁死自由度——语法外输出直接失败 = 程序化强制，不靠模型自觉

### 2.5 Windows OCR（Windows.Media.Ocr）——本报告实测验证

- **定位**：系统自带**本地、无多模态模型**的 OCR 引擎，作为 accessibility 树不可用时的截图→文本兜底通道
- **实测**（2026-08-03）：`AvailableRecognizerLanguages` = zh-Hans-CN（简体中文）、`IsLanguageSupported(zh-CN)` = True——**引擎可用、支持中文、零外部依赖**
- **实测链路**（`ocr-probe.py`，2026-08-03）：全屏截图 0.1s → 内存流解码 → **`recognize_async` 0.6s** → 输出 2341 字符文本——**成功识别 VS Code 编辑器内容、终端文本、中文**（混合屏幕场景），全程不依赖 accessibility / 多模态模型 / 外部服务
- **落地卡点记录**（winrt 3.x Python）：需装包 `winrt-Windows.Media.Ocr` + `winrt-Windows.Storage.Streams` + `winrt-Windows.Globalization` + `winrt-Windows.Foundation`（异步等待依赖，缺失会报 `ModuleNotFoundError: winrt.windows.foundation`）；`BitmapDecoder.get_software_bitmap_async()` **无参调用**（传 `BitmapPixelFormat` 会 `TypeError: Invalid parameter count`）
- **调用路径**：`OcrEngine.try_create_from_language(Language)` → `recognize_async(SoftwareBitmap)`（BitmapDecoder 从流解码）→ `OcrResult`
- **调用链路流程图**（技术细节，含数据形态）：

```mermaid
flowchart TD
    subgraph S1["① 截图"]
        A["ImageGrab.grab 全屏截图 0.1s"]
        B["PNG 字节"]
    end

    subgraph S2["② 内存流传递"]
        C["InMemoryRandomAccessStream"]
        D["DataWriter.write_bytes 写字节"]
        E["store_async 异步写入"]
        F["stream.seek 0 复位"]
    end

    subgraph S3["③ 解码"]
        G["BitmapDecoder.create_async 创建解码器"]
        H["get_software_bitmap_async 无参调用<br/>（传 BitmapPixelFormat 会报错）"]
        I["SoftwareBitmap"]
    end

    subgraph S4["④ OCR 识别"]
        J["OcrEngine.try_create_from_language<br/>Language 中文 zh-Hans-CN"]
        K["recognize_async 0.6s"]
        L["OcrResult"]
    end

    subgraph S5["⑤ 层级文本输出"]
        M["result.text 全文"]
        N["result.lines 逐行 OcrLine"]
        O["每行 words OcrWord<br/>text + 包围框位置"]
    end

    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G
    G --> H
    H --> I
    I --> J
    J --> K
    K --> L
    L --> M
    L --> N
    N --> O
```

**图注**：`OcrWord` 自带包围框位置 → 文本可与屏幕区域互映射（仿 browser-use 的 index 寻址）；`get_software_bitmap_async` 无参签名是实测踩到的坑（winrt 3.x 投影）。
- **层级结果**：`result.text` 全文 / `result.lines`（OcrLine）/ 每行 `words`（OcrWord 带 text + 包围框位置）——**天然支持"文本→屏幕区域"映射**
- **可借鉴**：OCR 词条自带位置框，可仿照 browser-use 把词条变成**带索引的可寻址文本元素表**，agent 按文本选择而非按像素猜；是 UIA 树查不到内容（DirectUI/Canvas 渲染、accessibility 未激活）时的**第二通道**——截图不依赖 accessibility，**直接绕开 VS Code accessibility 死锁**
- **维护状态（2026-08 调研）**：**未官宣弃用，但事实性停滞**——API 自 Windows 10 10240（2015）引入，Contract 十年未变（`UniversalApiContract v1.0`）；Windows 11 无更换引擎说明（PowerToys/NVDA 仍同 API 在用，短期内不会消失）；微软 OCR 投入已转移：云端 Azure AI Vision / Document Intelligence（旧版 API 官方标注"不推荐"）、端侧 Copilot+ PC NPU。**2026 年定位：可用的"死水"，不会再加能力**
- **与其他 OCR 对比（2026-08 调研）**：

| OCR 方案 | 中文准确率 | 速度 | 依赖/成本 | 维护状态 | 适用 |
|----------|-----------|------|-----------|---------|------|
| **Windows OCR** | 中下（竖排不支持、中文失败率高，PowerToys issue 实证） | 快（本地原生，实测 0.6s/全屏） | 系统内置零成本，但要求 MSIX 包身份 | API 停滞 10 年 | 屏幕取词、零依赖兜底、隐私敏感 |
| **Tesseract** | 一般（chi_sim 开箱弱） | 快（纯 CPU） | 开源免费，可训练 | 社区活跃（v5.x 2025 仍在发） | 打印文档批处理、可定制 |
| **PaddleOCR** | **最强**（PP-OCR 专攻中文，50+ 语言） | CPU 慢、GPU 快 | 开源 Apache-2.0，pip | 百度高活跃（70k★） | 中文文档、复杂版面 |
| **EasyOCR** | 中上（80+ 语言） | 慢（PyTorch CPU） | 开源免费 | 社区维护 | 多语言混合、快速原型 |
| **Azure/云 OCR** | 云上最强 | 网络延迟 | 按量付费 | 微软**主力投入** | 生产级复杂文档 |

> 诚实标注：云 OCR"最强"多来自厂商自报；Windows OCR 无公开量化 benchmark（社区靠 issue 实证）；Tesseract/PaddleOCR/EasyOCR 有 arXiv 实测可引（包装场景 Tesseract CER 最低、PaddleOCR CPU 最慢）。
> **对 mypi 的定位修正**：Windows OCR 作"兜底通道"成立（零依赖本地快），但**中文/复杂场景不做主通道**——本场景（读 mermaid 报错）报错文本为英文，实测可读；若未来要中文文档检测，主通道应选 PaddleOCR

## 3. 通用范式（5 条）

1. **统一语义通道降维**：全屏像素 → 单一结构化通道（UIA 控件树 / DOM 树 / OCR 词条表），每个元素有可寻址标识（Name/属性/index/文本）
2. **元素寻址语义化**：坐标/句柄/进程 ID 下沉库内部，对外"按名称找 → 按标识操作"（uiautomation Name 链、pywinauto 标题属性链、browser-use 元素 index、OCR 词条框）
3. **操作收敛为封闭原语 + schema 强制**：动作集白名单化（browser-use pydantic `extra='forbid'`、UI-TARS `ast.Call` 强制），参数语义化，模型只做"选择 + 填参"，语法外输出被程序拒绝
4. **文本优先于视觉**：DOM→markdown、控件树→标识符文本、截图→OCR 文本，agent 感知的始终是结构化文本，不依赖视觉模型
5. **多步闭环封装成单一程序接口**：把"切窗口→激活→打开→预览→截图→OCR"封装成一个 tool/CLI，agent 只声明意图，编排自由度归零（对 mypi 的直接映射）

## 4. 对 mypi 的启示

### 4.1 程序性接口形态（解决"skill 约束不够"）

**把 computer_use 闭环封装成 CLI（对齐项目 CLI Harness 标准），替代 agent 编排多步 mcp_call**：

```
computer-use-verify <file> [--kind mermaid]
  → 内部编排：切窗口 → PowerShell 打开文件 → 激活 accessibility → 预览
    → UIA 抓取（结构化文本通道）→ 找不到再截图 OCR（兜底通道）
  → 输出确定性 JSON：{ status: "ok"|"error"|"unknown", report: { uia?: 文本, ocr?: 文本, parse_error?: 行号 } }
```

- agent 只调一个命令，传文件路径——**编排逻辑在 CLI 程序里，随机性归零**
- CLI 返回结构化文本/JSON，agent 直接解读（非多模态友好）
- 这是"约束性更强的程序性接口"的落地形态：**skill 教认知（边界/坑），CLI 管执行（确定性）**

### 4.2 分层检测通道（解决"accessibility 死锁"）

```
主通道：UIA 文本（accessibility 激活时，结构化、快、较确定）
兜底通道：截图 → Windows OCR（不依赖 accessibility，本地、无多模态、支持中文）
确定性通道：check 的 mermaid parser 类（能静态判定的就不动 GUI）
```

- OCR 词条带位置框 → 可做"按文本找报错"（仿 browser-use 的 index 机制）
- 三个通道按确定性降级：parser > UIA > OCR

### 4.3 借鉴的元素寻址（减少 agent 思考负担）

- 抓取结果输出时给元素**编号/语义标识**（仿 browser-use highlightIndex、Windows-MCP label）——agent 拿编号直接引用，不思考坐标
- Windows-MCP 已有 label 机制（`interactive_nodes` 索引），mypi 抓取层可对齐输出

### 4.4 与已有资产的关系

- `built-in-cli/check/experimental/computer-use/`（README/SKILL.md/uia-probe/uia-direct-probe/ocr-probe）→ 实验结论已完备，CLI 化的输入素材齐了
- Windows-MCP/browser-use 预装 MCP 保留（操作层）；CLI 是**编排层**（把操作编排成确定性闭环）
- SKILL.md 保留为"认知文档"（边界/坑/原理），CLI 接管执行

## 5. 不能照搬的

- **uiautomation/pywinauto 的完整 API 面**（控件模式全量、backend 抽象）：mypi 只要"抓文本 + 找报错"，不需要完整 GUI 编程库
- **UI-TARS 的 GIL 语法层**（ast 解析器）：mypi 的 CLI 封装天然规避（agent 不直接输出动作），无需自建 DSL
- **browser-use 的 DOM 注入体系**（前端 JS 注入）：mypi 的场景是桌面应用（VS Code），不是浏览器
- 借鉴的是**设计范式**（结构化通道/元素寻址/封闭动作集/单一接口），不是具体实现

## 6. 参考

- uiautomation: https://github.com/yinkaisheng/Python-UIAutomation-for-Windows（链式按名寻址、控件模式）
- pywinauto: https://github.com/pywinauto/pywinauto（控件标识符即寻址路径）
- browser-use: https://github.com/browser-use/browser-use（highlightIndex + pydantic 动作注册表 `extra='forbid'`）
- UI-TARS GIL: https://github.com/bytedance/UI-TARS（prompt.py 动作空间 + action_parser.py `ast.parse` 强制）
- Windows OCR: https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine（本地无多模态 OCR；实测 zh-Hans-CN 可用）
- Windows-MCP label 机制: `.mypi/mcp/venv/.../windows_mcp/desktop/service.py` `get_coordinates_from_label`（interactive_nodes 索引）
