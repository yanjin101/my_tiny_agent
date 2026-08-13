# Spec: screen-mcp 自研 MCP 规格

> 创建日期: 2026-08-05 01:45
> 场景: nuphus-mcp 桌面感知性能不合格（完整感知 4.8s，其中 PaddleOCR 3.7s），用户拍板自研 MCP（2026-08-05 修订：统一 TS 技术栈，不用 Rust——性能瓶颈在调度不在语言，Rust 无红利），深度融合 OCR（win OCR + Paddle）与 Win32 API，落地"确定性工程"定位

## 业务场景

小脑（kimi agent runtime）通过 MCP 工具面感知屏幕 + 操作窗口。当前依赖 nuphus-mcp：性能不合格（单次感知 4.8s，PaddleOCR 占 77%），且感知与操作跨 MCP 往返（截图 → 再 MCP perceive）浪费时延。需要自研 MCP：深度融合各类 OCR 与 Win32 API，把确定性工程（布局/激活/窗口标题等不依赖 OCR 判断的原语）与 OCR 双通道合并到一个进程。

## 性能调研结论（先决问题："Rust 对性能提升大不大"）

**结论：Rust 语言本身对性能提升不大——nuphus-mcp 本身就是 Rust 写的**（`crates/desktop-api`，Rust + ort/ONNX Runtime + ndarray）。真正瓶颈是工程调度：

| 瓶颈 | 位置（nuphus 源码） | 优化手段 | 预估收益 |
|------|---------------------|---------|---------|
| 逐框串行推理 | `paddle_ocr.rs:92` `for &box in &boxes { recognize() }` | **批量推理**（220 框合成 1 个 batch 张量一次推理） | 3.7s → ~0.5s（7-8×） |
| 全图 220 框冗余识别 | `perceive.rs` 全图走 det+rec | **区域聚焦**（coarse-to-fine：全图只跑 win OCR，中文乱码区才聚焦 Paddle） | 再省一个数量级 |
| 模型版本旧 | `models.rs` `ch_PP-OCRv4_*` | 升级 v6（官方宣称 5.2× CPU，需实测） | 待验证 |

**对照基准**：PP-OCRv4 CPU 官方 benchmark 17 框 = 330ms；nuphus 220 框 3.7s ≈ 官方同框数 11 倍。慢在调度，不是 OCR 算法本身。

**⚠️ 2026-08-05 实测修正（推翻"批量 7-8x"预估）**：`onnxruntime-node` 实测 batch 曲线——batch=1 → 12.5ms/框，batch=4 → 10.9ms/框（最优），batch=16+ 退化（17.9ms/框）。**固定开销仅 ~1.6ms/框（非预估 9ms）**：220 框场景 batch=4 分批 2386ms vs 串行 2802ms，**仅 1.17x**。模型是"batch 加速退化型"（CPU EP 对 batch 维处理不佳）。

**→ 性能第一手段 = 聚焦（coarse-to-fine），不是批量**：全图 220 框 rec ≈ 2.8s；聚焦 20 框 rec ≈ 250ms + det 480² 31ms ≈ **0.3s（10 倍）**。批量仅锦上添花（再省 17%）。

**✅ 2026-08-05 PP-OCRv6 实测（v4 → v6_small 升级决策）**：实测 v6_small（PaddleX 官方 ONNX，9.9MB det + 21.2MB rec）全面优于 v4：

| 指标 | v4 | v6_small | v6_medium |
|------|-----|----------|-----------|
| rec batch=1 | 12.8ms/框 | **9.1ms（快 1.4x）** | 38.6ms |
| rec batch=4 | 10.6ms/框 | **8.4ms（快 1.26x）** | 40ms |
| rec batch=16 | 17.5ms/框（退化） | **10.0ms（batch 友好）** | 42ms |
| det 480² | 30ms | 33ms（持平） | 179ms |
| 屏幕准确率 | `graphengiX`（错） | **`graph engi`（准）** | 准 |
| 模型体积 | 4.7+10.9MB | 9.9+21.2MB | 62+76MB |

**结论：升级 v6_small**——rec 快 1.3-1.7x + batch 友好（v4 是退化型）+ 准确率提升（屏幕场景官方 79.7% vs v5 68.1%）+ 体积仅 2 倍（可接受）。medium 在 CPU 慢 3-4 倍不可选。**ONNX 格式可用性**：PaddleX 官方提供 v6 ONNX（`{name}_onnx` 变体，`engine="onnxruntime"` 触发下载），无需 paddle2onnx 转换，模型文件纯 TS 加载。

**自研 MCP 的真实价值**（不是语言红利）：
1. 深度融合：win OCR + Paddle + Win32 API 一个进程（TS + FFI），消除"截图 → 再 MCP perceive"两次往返
2. **感知分层（核心）**：coarse-to-fine 让 Paddle 只在聚焦区域跑（220 框 → 10-20 框，10 倍）；批量推理做最后 17% 优化
3. 确定性原语：布局/激活/窗口标题不依赖 OCR 判断（术语表"确定性工程"登记）

## 约束

- 语言：**TypeScript（统一本项目技术栈，2026-08-05 用户拍板弃 Rust）**——Paddle 推理用 `onnxruntime-node`（微软官方 Node 绑定），Win32 直调用 `koffi` FFI
- 最小技术残留：Windows OCR（`Windows.Media.Ocr` WinRT API）TS 无原生绑定，保留现有 Python 子进程（`win-ocr.py` + `.mypi/mcp/venv`，实测 220ms/次）——这是有明确理由的例外，不是技术栈分散
- 离线自包含：Paddle 模型本地加载（复用 nuphus 现成模型文件 `ch_PP-OCRv4_det/rec.onnx` + `ch_PP-OCR_keys_v1.txt`），不依赖外部服务；模型目录可配置（环境变量 + 平台自适应回退）
- 双通道不砍：Windows OCR 中文 0/9 精确匹配（实测仅够英文/文件名粗匹配），中文语义必须靠 Paddle
- Paddle padding（48×320 rec 输入）是模型硬约束，不能砍；能砍的是"逐框 220 次推理"（→批量）和"220 框本身"（→聚焦）
- MCP 协议：符合 MCP 标准（mypi 侧经 mcp-client 消费，工具名 `mcp__..._screen_*` 对齐）

## 核心决策

| # | 决策 | 内容 | 理由（用户原话/讨论结论） | 落点 |
|---|------|------|--------------------------|------|
| S1 | **自研 MCP，统一 TS 技术栈**（2026-08-05 修订：弃 Rust） | 用 TypeScript 自研 MCP（参考 nuphus 架构），不修补 nuphus-mcp。**Paddle 推理 = `onnxruntime-node`（微软官方 Node 绑定，加载 nuphus 现成 ONNX 模型）；Win32 直调 = `koffi` FFI（user32.dll）；Windows OCR = 保留现有 Python 子进程** | "nuphus-mcp 这个工具做的非常垃圾 性能完全不合格 我需要写自己的 mcp 深入融合各类 ocr 和 win32api"（2026-08-05）；"既然性能提升不大 那就别用 rust吧 统一本项目语言技术栈"（2026-08-05，性能调研结论：nuphus 已是 Rust，瓶颈在调度不在语言） | 本规格 |
| S2 | **性能瓶颈 = 调度不是语言** | 性能目标靠批量推理 + 区域聚焦达成，不靠换语言 | 调研结论：nuphus 已是 Rust，逐框串行 220 次 ONNX rec 推理才是 3.7s 主因（见"性能调研结论"节） | 本规格 + design |
| S3 | **coarse-to-fine 感知分层** | 全图只跑 win OCR（快），小脑判断中文乱码 → `screen_perceive_region` 聚焦 → Paddle（区域小、快且准） | "先用 window ocr 要是识别到中文乱码 小脑会判断这是中文乱码然后使用聚焦工具专门对中文乱码区间进行 padding 然后用 paddle ocr"（2026-08-05） | design 感知策略 |
| S4 | **确定性工程定位** | 布局/激活/窗口标题等确定性原语不依赖 OCR；OCR 只负责文本语义 | 术语表"确定性工程 × Agent 混合驱动"：不能出错的环节交工程逻辑，动态决策交 Agent（open-code-review 定义） | 本规格 + terminology.md |
| S5 | **双通道保留** | win OCR 英文/文件名 + Paddle 中文，合并去重 | 实测：win OCR 中文 0/9 精确匹配（错字 `贳/费`、`恚/期`），只够英文粗匹配；中文语义必须 Paddle | design 双通道 |
| S6 | **Win OCR 保留 Python 子进程**（2026-08-05 拍板） | Windows OCR（`Windows.Media.Ocr` WinRT）TS 无原生绑定，保留现有 `win-ocr.py` + `.mypi/mcp/venv` 子进程（实测 220ms/次） | 用户选"保留 Python 子进程"：TS 无 WinRT OCR 绑定，硬替代（PowerShell ~1s 更慢 / FFI 啃 WinRT COM 大坑） | 约束 + design 双通道 |
| S7 | **Win32 直调 = koffi FFI**（2026-08-05 拍板） | 窗口操作（截图/激活/布局/标题）用 `koffi` FFI 在 Node 进程内直调 `user32.dll`（`SetForegroundWindow`/`GetWindowRect` 等），不启动子进程 | 用户选"koffi FFI 直调"（解释 FFI 后拍板）：窗口操作是确定性原语 + 高频调用，子进程每次往返开销累加明显；koffi 是 Node 调系统 API 标准库 | 本规格 + design |
| S8 | **PP-OCRv6_small 升级**（2026-08-05 拍板；**同日两次修正，终态：v6 默认**） | 模型从 PP-OCRv4 升级 v6_small（PaddleX 官方 ONNX：9.9MB det + 21.2MB rec），字典 6623 → 18708 字符（多语言+emoji）。**⚠️ 修正过程**：① 实测 v6 中文全乱码 → 一度回退 v4 默认；② 调研（`research/2026-08-05-1139`）指出疑为集成问题；③ **根因确认 = `parseV6Dict` 两个 bug**：YAML 单引号转义 `''`→`'` 未处理（`- ''''` 被解析成 `''`）+ `trim()` 吃掉全角空格 U+3000（`- 　` 裸条目被丢弃）→ 字典 18708 从第 7 项起全部错位 → CTC 解码全乱码。**修复后字典与官方 `ppocrv6_dict.txt` 逐位 100% 一致，v6 中文复原实测 ≥ v4**（`里面`/`禁止`/`协作开发` v4 错字 v6 全对）。**终态：默认 v6**（batch 友好 + 中文更优），`SCREEN_MCP_MODEL_VERSION=v4` 显式回退（特殊场景） | 实测（2026-08-05）：v6_small rec 8.4ms/框（v4 10.6ms，快 1.26x）+ batch 友好；官方 release v6 vs v5 识别 +5.1%（SWHL ONNX 独立评测 CharMatch 95.15%）；medium CPU 慢 3-4x 不可选。根因修复验证：`parseV6Dict` 回归单测 + VSCode 真实窗口复原对比（v6 ≥ v4） | 本规格 + design §2/§4 |
| S9 | **全并行双通道 + 区域择优**（2026-08-05 实测拍板） | win OCR 与 Paddle v6 全图**同时跑**（Promise.all），坐标 IoU 重叠块择优（乱码率→完整性→长度），不重叠各自保留 | 实测：并行 1039ms vs 串行 1673ms（**快 38%**）；Paddle 被抢核仅退化 8.3%（MLAS 多线程自适应）；win 退化 42% 但非瓶颈。单 Paddle 大文本已够（v6 英文不弱于 win），win 保留作小字兜底 + 区域互补 | 本规格 + design §4 感知策略 |
| S10 | **准确率提升体系**（2026-08-05 拍板，逐项优化；**同日修正：conf 衰减**） | ① **置信度进择优**：rec CTC 解码带出 top-1 softmax 概率，qualityScore 第一判据 + `UiElement.conf` 字段；② **GB2312 一级常用字表**（内嵌 3755 字数据）：乱码率从"Unicode 区段"升级为"常用字白名单"，解决合法罕见 CJK（`玱圩弁叔浃衍` 型）漏检；③ **聚焦自动放大**：det 低响应/rec 低置信区域 2x 放大重识别（屏幕矢量字体放大更准）；④ **合并对齐加文本相似度**：行合并 + IoU 候选过滤 + 归一化文本相似度辅助，解决 Paddle 拆行 vs win 整行导致的重复文本；⑤ **难例反馈**：`PerceiveResult.low_conf` 区域进 digest + 落盘，小脑对 low_conf 区主动聚焦。**⚠️ S10 修正（实证）**：conf 加成 × (1-乱码率) 衰减——v6 中文 conf 虚高（0.99 也乱码），乱码率高时模型在瞎编，白名单乱码率压制虚高 conf | 用户评估："目前的ocr择优算法和视觉聚焦算法真的足够好了吗 我要重点提升准确率"（2026-08-05）；拍板："可以 按你说的一个个优化"。现状：性能已达标（并行 1162ms），准确率短板在①置信度被丢弃②形近/罕见字误识别③det 960 分辨率上限④行拆分重复⑤无难例闭环。**实证修正（2026-08-05）：v6 中文 conf 与正确性脱钩，乱码率衰减是必要制衡** | 本规格 + design §4 |
| S11 | **消费层替换：nuphus → screen-mcp**（2026-08-05 拍板，architecture D7） | screen-mcp 补 3 个工具（`screen_windows_list`/`screen_screen_size`/`screen_window_move`，对齐 nuphus `desktop_*` 语义）；消费层 `NuphusBridge` → `ScreenMcpBridge`（`desktop_*` → `screen_*` 映射，dispatch/layout 编排零改动）；`digestPerceive` 改一体化 `screen_perceive`/`screen_perceive_region`（消除重复截图/双通道/digest） | 用户拍板："1 C（薄 bridge）2 补（windows_list）3 尽可能不修改架构 替换nuphus"（2026-08-05）。消费层需 `desktop_windows_list`（cmdAct fallback/layout verify/clear_obstacles）、`desktop_screen_size`、`desktop_window_move`（clear_obstacles 移遮挡），screen-mcp 现有工具面缺这 3 个 | 本规格 + design §6 |

## 接口定义（工具面草案，最终以 design 为准）

对齐现有 11 个 `screen_*` 工具契约（`src/openhands-client/tools/types.ts`，来源 engine.ts MCP_TOOLS 冻结参考）：

| 工具 | 职责 | 感知性能相关 |
|------|------|------------|
| `screen_perceive` | 窗口/全屏感知（消化摘要：元素/文本/报错命中/确定性信号） | 全图分支只跑 win OCR（目标 0.3s） |
| `screen_perceive_region` | 区域聚焦感知（截局部 + OCR，用于中文乱码区 padding） | 聚焦分支跑 Paddle（目标 ~0.5s） |
| `screen_act` / `screen_click` / `screen_type` / `screen_hotkey` / `screen_scroll_page` | 动作原语（Win32 输入） | 确定性动作，不依赖 OCR |
| `screen_window_title` / `screen_layout_windows` / `screen_clear_obstacles` | 窗口布局/激活确定性原语 | Win32 API，零 OCR |
| `screen_back` | 导航回退 | — |
| `screen_windows_list`（S11 新增） | 窗口枚举（确定性，对齐 nuphus `desktop_windows_list`：hwnd/title/rect{x,y,width,height}/visible） | Win32 API，零 OCR |
| `screen_screen_size`（S11 新增） | 屏幕尺寸（确定性，对齐 nuphus `desktop_screen_size`：{width,height}） | Win32 API，零 OCR |
| `screen_window_move`（S11 新增） | 移动窗口（确定性，对齐 nuphus `desktop_window_move`：{hwnd,x,y}，clear_obstacles 移遮挡用） | Win32 API，零 OCR |

**新增能力（相对 nuphus）**：批量推理接口（det 后一次 batch rec）、截图缓存（内容指纹不变不重跑 OCR）、det/rec 分离调用（聚焦场景可跳过 det 直接 rec 已知框）。

## 成功标准

1. **性能**：全图感知（win OCR 通道）≤ 0.5s；区域聚焦感知（Paddle 批量）≤ 1.0s；完整感知（双通道合并）≤ 1.5s（对照当前 4.8s，≥ 3 倍提升）；**S10 不劣化**：放大路径仅按需触发，不阻塞主链路
2. **双通道准确率不降**：中文语义仍靠 Paddle（与 nuphus 对比同一测试图，中文识别一致或更优）；英文/文件名 win OCR 通道保持当前水平
3. **确定性原语**：窗口标题/布局/激活不依赖 OCR，OCR 故障时这些工具仍可用
4. **MCP 兼容**：工具面覆盖现有 11 个 screen_* 契约，mypi 侧 mcp-client 零改动接入（或最小改动）
5. **离线自包含**：模型本地加载，无外部服务依赖；模型目录经环境变量可配
6. **闭环验证**：自测试命令覆盖所有原始目标（性能 + 准确率 + 确定性原语 + MCP 兼容），非只测最后改的那个
7. **S10 准确率**（2026-08-05 新增）：① rec 低置信区域可标记（`conf < 0.6` 进 `low_conf` 列表）；② 罕见 CJK 乱码（`玱圩弁叔浃衍` 型合法字）被判为疑似；③ 择优结果对同一测试图不劣于 S9；④ 合并结果无 Paddle 拆行 vs win 整行的重复文本；⑤ 聚焦放大路径对低分辨率小字识别有提升（对照缩小前）

## 待办/开放问题

- **常驻 Python OCR 进程（S12，2026-08-05 完成）**：win OCR 总耗时 1038ms 中 ~700ms 是 **Python 启动 + 进程创建**（非 OCR 引擎，引擎仅 ~85ms）。**实现**：① `win-ocr.py` 加 `--serve` 常驻模式——stdin 逐行读图片路径 → OCR → stdout 逐行输出 JSON（`out()` 单行 JSON，空行/EOF 退出），引擎缓存复用；② TS 侧 `WinOcrServer` 类（screen-mcp `src/vision/win-ocr.ts`）：lazy 启动子进程（首用拉起）、顺序队列（stdin/stdout 天然串行）、进程崩溃自动重启（exit 事件 → 当前请求失败 + 后续请求重启）、`close()` 关闭；③ 集成：`mcp-server.ts` 的 `perceiveFull`/`perceiveRegion` 从一次性 `execFile` 换常驻实例（`ScreenToolContext.winOcr`，环境不可用置 null → Paddle 兜底）；④ 单测 11 项（`tests/vision.test.ts`：lazy 启动/队列串行/崩溃自愈/close，mock spawn 不依赖真实 venv）。**实测**（`tests/exp-ocr-server.ts`，全屏 1920x1080 127 行）：一次性 819ms → 常驻稳定态 592ms（省 ~227ms Python 启动）；小图 400x300 常驻第 2 次起 77-79ms（引擎缓存复用生效）。**结论**：启动开销已消除（小图 ~78ms 印证"引擎本身 ~85ms"）；全屏大图识别本身 ~590ms 是真正的耗时大头（127 行文本量大），需靠感知策略（区域聚焦/窗口级感知优先）解决，非进程驻留范畴。**消费层**（`src/openhands-client/tools/win-ocr.ts`）S11 一体化后不再直接调 winOcr，无需改。**统一闭环（2026-08-05 完成，3 轮 e2e）**：目标 = 消费层替换后整条链路可用（mermaid 报错检测）。第 1 轮暴露 `desktop_mouse` 映射漏登记（dispatch cmdClick/cmdScrollPage 聚焦点击报"未知 desktop_* 工具"——TOOL_MAP 已补 `desktop_mouse → screen_click`，映射测试 2 项）；第 2 轮小脑完整执行命中报错（`Parse error on line 8:`，窗口级 2 次 + 区域聚焦 1 次 3 次一致，y:415 定位 13.1 两层协议栈 mermaid 块，疑似 `<br/>` 节点文本致解析失败），但结论（ObservationEvent finish）被 transport 投影默认丢弃 → 大脑看不到（坑 44：大脑 sleep+tail 阻塞轮询旁观）；第 3 轮补 `observation` 事件投影（types.ts TransportEvent + parseWsEvent，单测更新）+ 大脑驱动 cron 后，**t+119s 小脑结论经 observation 事件实时到达大脑，验收成功**——工具调用 12 次全流程，S12 常驻 OCR 在真实链路生效（perceive 返回 win_ocr 数据）
- 截图缓存策略：指纹粒度（窗口级/区域级）、失效时机（窗口大小/焦点变化）——design 阶段定（当前实现：内容指纹 + LRU，已够用）
- **S10 数据文件位置**：GB2312 一级字表（3755 字）作为内嵌数据文件放 `src/vision/`（不引入依赖，~11KB 常量导出）；放大阈值/置信度阈值（0.6/0.5）design 阶段定，可配不硬编码
- **S10 实证验收**（2026-08-05 真实截图，`tests/accuracy-s10.ts` + `tests/reconstruct-vscode.ts`）：① conf 分布真实生效——60-67 块 avg 0.92、low_conf（<0.6）6 块全部是真实难例（乱码/碎片区）② 罕见 CJK 白名单生效——low_conf 块字全是 GB2312 一级外（丁俣竚刘廥武漕琇虡冱...）判疑似 ③ 放大兜底有效但有限——6 块中 1-2 块真正改善（`溓栈溓`→`1` conf 0.377→0.873），图形区放大后 conf 高但文本仍乱码 → **质量择优替换**（放大分 > 原块分才替换，防高置信乱码顶替）④ 行合并无误伤——8 组"重复"全是不同坐标的真 UI 重复（行号/双窗口）⑤ 性能不劣化（全图 715ms，放大按需）。**复原度基线（VSCode 窗口 1294x1399，`tests/reconstruct-vscode.ts`）**：v6 修复后中文复原实测 ≥ v4（`复利工程：Agent协作开发方法论`/`里面是什么`/`禁止` v4 错字 v6 全对，`磨刀不误砍柴工`/`目录即信息` 双模型全对）；英文/数字/路径复原高（win OCR + Paddle 英文）。**死区分析（`tests/dead-zone.ts`）**：62 重叠对中真死区仅 1 类（窗口控制按钮图标——det 图形误检，rec 救不回）；44% 互补率（24 组 win 差 Paddle 兜底 + 3 组反向）验证双通道价值。**win 拆字信号实验（`tests/exp-split-focus.ts`）**：win 中文拆字（`复 利 工 程`）字对率 ~90%+（无 det 缩放损失）**高于 Paddle**；"聚焦放大 Paddle 兜底"不成立（放大后仍错字且不稳定）；"win 去空格打分"择优公平化失败——字符级判据无法区分字对拆字（`复 利 工 程`）与垃圾拆字（`现 在 a nt 开 发`），加权无两全阈值。**S8 根因修复（2026-08-05）**：v6 中文乱码 = `parseV6Dict` 两个 bug（YAML `''` 转义 + `trim()` 吃 U+3000），修复后字典与官方 100% 一致（18708/18708），v6 恢复默认。**UIA 实测（2026-08-05，`src/../.mypi/temp/uia-*.py`）**：VSCode（Electron）UIA 控件树 ≈ 空（仅窗口外agent-server+原生按钮），TextPattern 仅暴露菜单/活动栏文本（582 字符，无坐标、无正文）；资源管理器 UIA 同样浅——**UIA 第三通道对核心场景（Electron 自绘）价值有限，降级为"tab 名/菜单确定性校验源"候选，非优先项**。**多模型并行实验（2026-08-05，`tests/exp-dual-model.ts`）**：① 双 Paddle（v4+v6）并行择优 52.7% < 单 v6 54.9%（v4 是退化资产，择优时 v4"高分错字"压过 v6 正确块，且耗时翻倍 3170ms）② 三模型投票（v4+v6+win 多数一致）75.1% < v6+win 79.7%（v4 碎片与 win/v6 形成"错误一致" → 2/3 采用错）③ 双模型一致性（v6+win 同则采异则降级）= 79.7% 与现状持平——**当前 qualityScore 择优已等价一致性校验，无增量**；v4 彻底退场（连回退选项可移除）。**后续方向**：① det 把图形误检成文字框是低置信主因（rec 层救不回）——优化 det 概率图阈值/置信过滤 ② medium 模型（官方 release 综合最优，CPU 慢 3-4x，可作精度优先选项）③ **中文择优是语义级问题**（`禁正`vs`禁止`、`a nt`vs`agent`），字符级信号到天花板——需轻量中文词表/常用词匹配或 LLM 后校验（成本高，后续评估）④ win OCR CJK 拆字合并正则（Text-Grab/PowerToys 生产级，`(^[\p{L}-[\p{Lo}]]|\p{Nd}$)|.{2,}`）——基于 word 语言类型合并（CJK 单字拼、拉丁留空格），解决"字对拆字 vs 垃圾拆字"择优死结 ⑤ 数字形近盲区（3/9 两通道都错）⑥ 消费层替换落地（S11）
