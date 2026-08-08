# Design: screen-mcp 自研 MCP（TS 技术栈，替代 nuphus-mcp 桌面层）

> 创建日期: 2026-08-05 02:30
> 场景: nuphus-mcp 桌面感知性能不合格（完整感知 4.8s，PaddleOCR 逐框串行 220 次推理占 3.7s），自研 MCP 统一 TS 技术栈（specs/computer-use/screen-mcp.md S1-S7）：Paddle 用 `onnxruntime-node`、Win32 用 `koffi` FFI、Windows OCR 保留 Python 子进程。设计依据：nuphus 源码（`paddle_ocr.rs`/`perceive.rs`）+ onnxruntime-node 冒烟实测（rec 动态 batch ✅、det 全图推理 ✅）。

## 1. 模块定位

**screen-mcp = 自包含 MCP server**（`built-in-cli/screen-mcp/`，独立包 `@mypi/screen-mcp`），替代 `@nuphus/nuphus-mcp` 在 mypi 桌面自动化链路中的位置：小脑（kimi agent runtime）经 MCP 工具面感知屏幕 + 操作窗口。

- 解决：感知性能（4.8s → 目标 ≤1.5s）+ 感知/操作跨 MCP 往返（截图 → 再 perceive）+ 依赖 Rust 二进制（技术栈统一）
- 不解决：场景决策（那是小脑/大脑）；项目规范检查（那是 check）；浏览器自动化（那是 browser-use）
- 消费方式不变：computer-use / openhands-client 仍按 MCP 协议消费，工具名对齐 `mcp__..._screen_*`

## 2. 技术栈与依赖

| 能力 | 实现 | 理由 |
|------|------|------|
| Paddle 推理 | `onnxruntime-node`（微软官方 Node 绑定，CPU） | 动态 batch 实测 ✅；**模型 = PP-OCRv6_small（默认）**——batch 友好（rec 8.4ms/框）+ 中文实测 ≥ v4（2026-08-05 根因修复后：`parseV6Dict` 两个 bug 导致 v6 曾全乱码，修复后字典与官方 100% 一致）；`SCREEN_MCP_MODEL_VERSION=v4` 显式回退 v4（特殊场景） |
| Win32 直调 | `koffi` FFI（`user32.dll` + `gdi32.dll`） | 窗口操作/截图是确定性原语 + 高频调用，进程内直调零往返；C ABI 可直接 FFI（BitBlt/PrintWindow/SetForegroundWindow/GetWindowText/SendInput 均为纯 Win32 C API） |
| Windows OCR | 保留现有 Python 子进程（`win-ocr.py` + `.mypi/mcp/venv` winrt） | `Windows.Media.Ocr` 是 WinRT API，TS 无原生绑定；PowerShell 更慢（~1s）；FFI 啃 WinRT COM 是大坑 |
| 截图 | GDI（`BitBlt` 截屏 + `PrintWindow` 截窗口）经 koffi | ⚠️ xcap（nuphus 用）底层是 Windows.Graphics.Capture（WinRT），TS 调不了；GDI 是纯 Win32 C API，BitBlt 足够本场景（区域/窗口截图，非录屏） |
| 图片处理 | 手写 resize（bilinear）+ 归一化（TypedArray） | 220 框 × 48×320 小图 ≈ 千万级操作，TS 几十 ms 可接受；不引入 sharp/canvas 重依赖 |

**模型文件**：PP-OCRv6_small（默认，PaddleX 官方 ONNX `PP-OCRv6_small_{det,rec}_onnx/inference.onnx` + `inference.yml` 内嵌 18708 字符字典）；v4 保留回退（`SCREEN_MCP_MODEL_VERSION=v4`）。模型目录：环境变量 `SCREEN_MCP_MODELS_DIR` → `$APPDATA/Nuphus/models` → 项目 `.mypi/models`。

**S8 根因修复（2026-08-05）**：v6 中文曾全乱码（`圩夜尕丏丮収夎`），一度回退 v4；根因 = `parseV6Dict` 两个 bug——① YAML 单引号字符串转义 `''`→`'` 未处理（`- ''''` 被解析成 `''`，从第 7 项起错位）② `line.trim()` 吃掉全角空格 U+3000（`- 　` 裸条目被丢弃，18708→18707）。修复后字典与官方 `ppocrv6_dict.txt` 逐位 100% 一致（18708/18708）。

## 3. 代码结构

```
built-in-cli/screen-mcp/           ← 自包含 MCP server（独立包 @mypi/screen-mcp）
├── package.json                   ← deps: onnxruntime-node / koffi
├── bin/screen-mcp.js              ← CLI 入口（help --json / mcp / self-test / perf）
├── src/
│   ├── index.ts                   ← 入口（命令分发）
│   ├── mcp-server.ts              ← stdio MCP server（工具面注册，11+ 个 screen_* 契约）
│   ├── types.ts                   ← 工具契约 + 内部类型（对齐 src/openhands-client/tools/types.ts）
│   ├── vision/
│   │   ├── paddle.ts              ← onnxruntime-node 封装（det session + rec session 生命周期）
│   │   ├── detect.ts              ← det 预处理 + 后处理（bitmap 阈值 + 连通域，移植 nuphus postprocess_det Case 2）
│   │   ├── recognize.ts           ← rec 预处理（48×320）+ 批量推理 + CTC 解码
│   │   ├── win-ocr.ts             ← Python 子进程通道（复用现有 win-ocr.py，仅路径解析）
│   │   └── merge.ts               ← 双通道合并（win 优先 + Paddle 补 + 去重）
│   ├── win32/
│   │   ├── ffi.ts                 ← koffi 库加载（user32/gdi32 函数声明）
│   │   ├── screenshot.ts          ← BitBlt 区域截图 / PrintWindow 窗口截图（BMP 落盘）
│   │   ├── window.ts              ← EnumWindows 枚举 / GetWindowText 标题 / SetForegroundWindow 激活 / GetWindowRect 布局
│   │   ├── input.ts               ← SendInput 鼠标/键盘 / keybd_event 热键
│   │   └── layout.ts              ← SetWindowPos 布局 / 移出屏幕清遮挡（移植 engine win32-place.py 语义）
│   ├── digest.ts                  ← 感知消化（元素表 → 摘要 + 确定性信号 content_changed/no_progress/errHits）
│   ├── cache.ts                   ← 截图缓存（内容指纹不变不重跑 OCR）
│   └── self-test.ts               ← 自测试命令（性能 + 准确率 + 确定性原语，闭环验证）
└── tests/                         ← 单测（det 后处理 / CTC / 双通道合并 / FFI mock）
```

## 4. 感知流水线（核心）

### 4.1 全并行双通道感知（spec S3 + S9，2026-08-05 升级）

```mermaid
sequenceDiagram
    participant CB as 小脑 (agent)
    participant MCP as screen-mcp server
    participant GDI as Win32 GDI
    participant WOCR as win-ocr.py (Python 子进程)
    participant PD as Paddle v6 (onnxruntime-node)

    rect rgb(240,248,255)
        note over CB,PD: 全图感知 screen_perceive（全并行，S9）
        CB->>MCP: screen_perceive(target_hwnd)
        MCP->>GDI: BitBlt/PrintWindow 截图
        GDI-->>MCP: 截图 (40ms) → 缓存指纹
        par 双通道并行（Promise.all）
            MCP->>WOCR: 子进程 OCR（异步 execFile）
            MCP->>PD: det + batch rec 全图
        end
        WOCR-->>MCP: 文本行（英文/文件名）
        PD-->>MCP: 文本块（中文/英文，带坐标）
        MCP->>MCP: IoU 区域匹配 + 择优合并（S9）
        MCP-->>CB: 消化摘要 + 确定性信号
    end

    rect rgb(255,248,240)
        note over CB,PD: 区域聚焦感知 screen_perceive_region（中文小字）
        CB->>MCP: screen_perceive_region(乱码/小字区)
        MCP->>GDI: 区域截图
        GDI-->>MCP: 小图
        par 双通道并行
            MCP->>PD: det + batch rec（聚焦区）
            MCP->>WOCR: 子进程 OCR（同区域）
        end
        PD-->>MCP: 文本（中文准）
        WOCR-->>MCP: 文本（英文补）
        MCP-->>CB: 聚焦摘要（区域择优）
    end
```

**双通道并行**（S9，2026-08-05 实测）：win OCR 与 Paddle v6 **同时跑**（win-ocr 异步 execFile 不阻塞事件循环 + Paddle 异步推理），总耗时 = max(两者) ≈ Paddle 主导。实测并行 1039ms vs 串行 1673ms（快 38%），Paddle 被抢核仅退化 8.3%（MLAS 多线程自适应）。

**区域择优合并**（S9 → S10 升级）：坐标 IoU 重叠的块，按 `置信度(conf) → 乱码率 → 完整性 → 长度` 判据选优（win 拆字 `现 在 a nt` vs Paddle `现在agent` → Paddle 优）；不重叠各自保留（win 小字英文粗匹配 + Paddle 中文互补）。**S10 新增置信度第一判据**：Paddle 侧 conf 来自 rec CTC 解码 top-1 softmax 概率（原实现丢弃）；win 侧无置信度信号 → conf=1.0（不参与置信度比较，靠乱码/完整性判据）。**S10 修正（2026-08-05 实证）**：conf 加成 × (1-乱码率) 衰减——v6 中文 conf 虚高（0.99 也乱码），乱码率白名单是可靠制衡，压制虚高 conf（乱码率 0.9 → 加成衰减 90%）。

**中文乱码判定**：小脑消费全图摘要时，发现文本含 CJK 乱码区（`贳/费`、`恚/期` 型错字）→ 主动调用 `screen_perceive_region` 聚焦该区域（Paddle 聚焦放大重识别）。

**常驻 Python 优化点**（待办）：win OCR 总耗时 1038ms 中 ~700ms 是 Python 启动 + 进程创建（引擎仅 ~85ms）。常驻进程可省 ~700ms（当前 win 非瓶颈，Paddle 主导总耗时，暂不实施）。

```
det 全图推理（1 次）→ bitmap 阈值 0.3 → 连通域提取框列表（步长 4）→ expand_box 膨胀
→ 每框 resize 48×320 + 归一化（TypedArray 批量预处理）
→ rec 批量推理（N 框合成 1 个 [N,3,48,320] 张量，1 次 session.run）
→ CTC 解码（逐框）→ 文本块（text + 坐标）
```

**实测数据**（onnxruntime-node 冒烟，CPU）：v6_small rec batch=1 → 9.1ms/框，batch=4 → 8.4ms/框（最优），batch=16 → 10.0ms（batch 友好）；det 960² → 164ms，480² → 33ms（与 v4 持平）。**220 框串行 ≈ 2.0s（v6_small）vs v4 2.8s**；聚焦区 10-20 框 ≈ 0.17s + det 33ms = **~0.2s（性能核心：聚焦 + v6_small）**。

### 4.2 det 后处理（移植自 nuphus `postprocess_det` Case 2）

det 输出 `[1,1,H,W]` 概率图 → 阈值 0.3 转 bitmap → 步长 4 采样 + DFS/BFS 连通域（min_area 100）→ 按 scale 映射回原图坐标。nuphus 还处理 `(N,6)` 输出（PP-OCR 新模型格式）——**兼容保留**（Case 1），同一 `det` 函数先判 shape。

### 4.3 rec 预处理与 CTC（移植自 nuphus `preprocess_rec` + `ctc_decode`）

- 预处理：`target_h=48, target_w=320`，等比缩放（Triangle 过滤 → TS 用 bilinear 等价）→ 均值 0.5 方差 0.5 归一化 → 右侧补零
- CTC 解码：`blank_id=0`、`space_id=num_classes-1`（保留空格）、去重合并（`max_idx != prev`）→ 字典映射（dict[0] 对应 class 1）
- **S10 置信度带出**：解码时同步记录每框 top-1 softmax 概率（或 top1-top2 差值，区分"多候选接近"的低信情形），`OcrBlock.conf ∈ [0,1]`。argmax 路径不变（文本仍是 max 索引拼出），仅**附加**置信度信号——零语义改动，纯增强
- **批量适配**：预处理阶段逐框产出的 `(48,320,3)` 归一化图合成 `[N,3,48,320]` 单张量（内存连续，一次 run）

### 4.4 双通道合并（spec S5 + S10 升级）

**S9 合并**：坐标 IoU 重叠块 → qualityScore（乱码率→完整性→长度）择优；不重叠各自保留。

**S10 三处升级**：

1. **置信度第一判据**（见 §4.1）：Paddle 侧 conf（CTC top-1 概率），win 侧 conf=1.0 不参与置信度比较
2. **GB2312 常用字白名单**：乱码率判断从"Unicode 区段"升级为"GB2312 一级 3755 字 + ASCII + 全角符号"白名单——合法罕见 CJK（`玱圩弁叔浃衍`）判为疑似乱码，消除已知局限
3. **文本相似度辅助对齐**：IoU 只做候选过滤（>0.2），**最终匹配以归一化文本相似度为准**（去空格/全角转半角/小写归一化）——解决 Paddle 拆行（一行两框）vs win 整行的重复文本问题；匹配上的块按判据择优，相似但坐标不重叠的块合并（选长者）

确定性信号（`content_changed`/`no_progress`/`errHits`）同现有 digest.ts 逻辑（指纹 Map + 连续 3 次相同放弃）。

### 4.5 聚焦自动放大（spec S10-③）

**触发**：det 后无框（低响应）或 rec 后 `conf < 0.6` 的区域 → 对该区域截图 2x 放大（区域坐标不变，截图尺寸翻倍）重跑 det+rec。

**原理**：屏幕字体是矢量渲染，放大后是干净边缘（非模糊插值）——小字从 8px → 16px，det 检测率和 rec 准确率显著提升。放大路径仅按需触发（低置信区域数量有限），不阻塞主链路。

**实现**：`perceiveRegion` 内第一轮 `conf < 阈值` 的块收集坐标 → 合并成放大区（并集 + 10% padding）→ 区域放大截图 → 重识别 → 用放大结果替换低置信块（坐标按缩放比还原）。

**可配不硬编码**：阈值 `LOW_CONF_THRESHOLD = 0.6`（design 默认值，环境变量可覆盖）。

### 4.6 难例反馈（spec S10-⑤）

**信号**：`PerceiveResult.low_conf: Array<{ text, x, y, w, h, conf }>`——本轮 conf < 0.6 的块列表（上限 10 条）。

**消费**：小脑发现 `low_conf` 非空 → 主动对低置信区调用聚焦放大（4.5 的兜底已自动做，这是给小脑的"哪里不可信"地图）；digest 摘要含 `low_conf_count`，进 trace 落盘（`.mypi/traces/`）供事后复盘——失败样本集中在哪（低分辨率/低对比度/彩色字）→ 定向优化。

## 5. Win32 确定性原语（koffi FFI，spec S4/S7）

| 原语 | Win32 函数 | 用途 |
|------|-----------|------|
| 窗口枚举 | `EnumWindows` + `GetWindowTextW` + `GetWindowRect` | `screen_layout_windows` 布局 / `screen_clear_obstacles` 清遮挡 / 窗口列表 |
| 窗口激活 | `SetForegroundWindow` + `ShowWindow` + 前台校验 `GetForegroundWindow` 重试 ≤2 | `screen_act` |
| 窗口标题 | `GetWindowTextW`（毫秒级） | `screen_window_title`（确认文档唯一可靠通道，不受 OCR 影响） |
| 布局 | `SetWindowPos`（含 `x:-32000` 移出屏幕） | `screen_layout_windows` / `screen_clear_obstacles` |
| 截图 | `BitBlt`（区域）/ `PrintWindow`（窗口，DWM 支持） | 感知输入 |
| 鼠标 | `SendInput`（move + down/up） | `screen_click` |
| 键盘 | `SendInput`（keydown/up + 热键修饰键） | `screen_type` / `screen_hotkey` / `screen_scroll_page`（PageDown/Up） |
| 屏幕尺寸 | `GetSystemMetrics` | `screen_perceive` 全屏默认区域 |

**FFI 声明形态**（koffi）：函数签名一次性声明（如 `GetWindowTextW(hwnd, buf, maxCount)`），调用无子进程开销。错误码映射：HRESULT/GetLastError → `ERR_SCREEN_MCP_*` 错误码（CLI Harness 标准）。

## 6. 工具面（MCP server 契约，对齐现有 11 个 screen_*）

| 工具 | 实现层 | 性能目标 |
|------|--------|---------|
| `screen_perceive {target_hwnd?}` | 截图 + win OCR + 合并 + 确定性信号 | ≤0.5s（win OCR 通道） |
| `screen_perceive_region {x,y,width,height}` | 区域截图 + Paddle det+batch rec + win OCR 并行 | ≤1.0s |
| `screen_act {hwnd}` / `screen_back {hwnd}` | Win32 激活/归还前台 | 毫秒级 |
| `screen_layout_windows {left_hwnd,right_hwnd}` | SetWindowPos | 毫秒级 |
| `screen_clear_obstacles {target_hwnd,target_keyword}` | EnumWindows + 移出屏幕 | 毫秒级 |
| `screen_click {x,y}` | SendInput | 毫秒级 |
| `screen_scroll_page {x,y,hwnd,direction}` | SendInput 键盘翻页 | 毫秒级（滚动不感知，perceive 确认生效） |
| `screen_hotkey {hwnd,keys}` / `screen_type {hwnd,text}` | SendInput | 毫秒级 |
| `screen_window_title {hwnd}` | GetWindowTextW | 毫秒级 |
| `screen_windows_list {}`（S11 新增） | EnumWindows + GetWindowTextW + GetWindowRect | 毫秒级 |
| `screen_screen_size {}`（S11 新增） | GetSystemMetrics | 毫秒级 |
| `screen_window_move {hwnd,x,y}`（S11 新增） | SetWindowPos（x:-32000 移屏外） | 毫秒级 |

**S11 新增工具返回值**（对齐 nuphus `desktop_*` 语义，消费层 `toWindows` 兼容）：
- `screen_windows_list` → `{ windows: [{ hwnd, title, rect: { x, y, width, height }, visible }] }`（`toWindows` 兼容 `windows`/`data`/数组三种形状）
- `screen_screen_size` → `{ width, height }`
- `screen_window_move` → `{ cmd: "window_move", ok, hwnd, x, y }`

**缓存**：窗口级截图按 (hwnd, 尺寸, 指纹) 缓存，指纹相同跳过 OCR（滚动感知时 content_changed 判定加速）；区域级按 (区域坐标, 指纹)。失效：窗口大小/焦点变化 → 指纹即变，自然失效。

### 6.1 消费层接入（spec S11：nuphus → screen-mcp 薄 bridge）

**原则（用户拍板）**：尽可能不修改架构，替换 nuphus。消费层 dispatch/layout 编排**零改动**，桥接层做工具名/参数/返回值适配。

**ScreenMcpBridge**（`openhand_service/tools/screen-bridge.ts`；2026-08-07 从 NuphusBridge/nuphus.ts 归位改名，消费层同步）：
- spawn `mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js`（mcp 模式）+ McpClient（复用现有 mcp-client.ts）
- `desktop_*` → `screen_*` 映射表：

| 消费层调用（desktop_*） | screen-mcp 工具 | 适配 |
|------------------------|----------------|------|
| `desktop_window_activate {hwnd}` | `screen_act {hwnd}` | 参数同名 |
| `desktop_input {mode:"hotkey",hwnd,keys:[]}` | `screen_hotkey {hwnd,keys:"逗号串"}` | keys 数组→逗号串；`pageup/pagedown` 键名兼容 |
| `desktop_input {mode:"type",hwnd,text}` | `screen_type {hwnd,text}` | 参数同名 |
| `desktop_click {x,y}` | `screen_click {x,y}` | 参数同名 |
| `desktop_windows_list {}` | `screen_windows_list {}` | 返回透传（`toWindows` 兼容） |
| `desktop_screen_size {}` | `screen_screen_size {}` | 返回透传 |
| `desktop_window_move {hwnd,x,y}` | `screen_window_move {hwnd,x,y}` | 参数同名 |

**digestPerceive 一体化**（`src/openhands-client/tools/digest.ts`，S11 唯一消费层逻辑改动）：
- 原分步：`desktop_screenshot/desktop_window_screenshot` 落盘 → `desktop_perceive {path}` → 自己 `mergeOcrTexts` 双通道 → `trackProgress`
- 改：直接调 `screen_perceive`/`screen_perceive_region`（一体化，返回**完整 PerceiveResult**——screen-mcp 已内置截图/双通道/择优/digest/确定性信号），消费层**直接用返回**（no_progress/content_changed/errHits 来自 screen-mcp，语义一致——同一逻辑移植，见 §4.6）
- 删除：本地截图落盘、`winOcrImage` 双通道（screen-mcp 已内置）、本地 `mergeOcrTexts`/`extractPerceive`
- 保留：`PerceiveResult` 结构（screen-mcp 返回字段兼容）、`digestPerceive` 签名（`call/targetHwnd/region/options`）

**消费层工具清单**（server.ts `SCREEN_TOOLS`）不变（11 个 screen_* 契约），`ScreenMcpBridge` 内部实现替换后小脑无感知。

## 7. 性能目标（可验证）

> ⚠️ 2026-08-05 实测修正：批量推理仅 1.17x（batch=4 最优，见 spec 性能调研节）——**性能第一手段 = 聚焦（coarse-to-fine）**，批量做最后 17%。

| 指标 | 当前（nuphus） | 目标 | 达成手段 |
|------|---------------|------|---------|
| 全图感知（win OCR） | 1.0s（仅 win 通道不可单独跑，含在 4.8s） | ≤0.5s | GDI 截图（40ms）+ win-ocr 子进程（220ms）+ 缓存 |
| 区域聚焦感知 | 3.7s（Paddle 全图逐框） | ≤1.0s | 区域截图（小）+ det 480²（31ms）+ rec 10-20 框批量（~0.25s） |
| 完整感知（双通道合并） | 4.8s | ≤1.5s | 上述组合（聚焦后 Paddle 不再全图跑） |

**闭环验证**：`self-test` 命令跑固定测试图（VS Code 窗口 220 框场景），断言：① 性能（每指标 ≤ 目标值）② 中文准确率（与 nuphus 同图对比一致或更优）③ 确定性原语独立可用（OCR 故障时 screen_window_title/layout 仍返回）④ 工具面覆盖 11 个契约。

## 8. 错误处理

- 错误码体系：`ERR_SCREEN_MCP_*`（如 `ERR_SCREEN_MCP_MODEL_MISSING` / `ERR_SCREEN_MCP_FFI` / `ERR_SCREEN_MCP_OCR`），CLI Harness 标准 JSON 输出
- 感知 best-effort：win OCR 失败 → Paddle 兜底；Paddle 失败 → 返回 `{ok:false,error}` 不抛异常（对齐现有 digestPerceive 语义）
- 模型缺失：报缺失路径 + 下载指引（对齐 nuphus `validate_ocr_models` 语义）

## 9. 范围

**包含**：
- Paddle 批量推理引擎（det + batch rec + CTC，TS 移植）
- 双通道感知 + coarse-to-fine 策略（win OCR 全图 / Paddle 聚焦）
- Win32 确定性原语（koffi FFI：窗口/截图/输入/布局）
- 截图缓存 + 感知消化 + 确定性信号
- MCP server（11 个 screen_* 契约）+ CLI（help --json / mcp / self-test / perf）
- 单测（det 后处理 / CTC / 合并 / FFI mock）+ 自测试命令（闭环验证）

**不包含**：
- YOLO 图标检测（icon_detect.onnx，80MB + AGPL 许可风险；确定性工程下图标语义后续单独评估）
- 模型升级 PP-OCRv6_small → medium（CPU 慢 3-4x，2026-08-05 实测否决——medium 仅服务端 GPU 场景可选）
- 浏览器自动化 / `desktop_vision`（BYOK）
- 跨平台（仅 Windows——koffi 调用 user32/gdi32 是 Windows 专属，`process.platform !== 'win32'` 时 CLI 明确报错退出）

## 10. 风险与对策

| 风险 | 对策 |
|------|------|
| onnxruntime-node 动态 batch 与模型版本兼容（实测 ✅） | 锁定版本（1.20.x）；self-test 含 batch=1/4 冒烟 |
| GDI 截图在 DWM/全屏独占/高分屏缩放下的正确性 | PrintWindow 走 DWM 渲染；高 DPI 感知进程声明（`SetProcessDpiAwareness`）；self-test 含窗口/区域两种截图 |
| koffi FFI 函数签名/指针错误（Win32 常见坑） | 逐个原语单测（真实窗口枚举/标题/激活）；先 window 后 input |
| Python 子进程路径/venv 缺失 | 复用现有 resolveVenvPy/resolveProjectRoot；缺失时报 ERR 且 Paddle 兜底 |
| 220 框全量场景（极端） | 批量推理已降 2.9s→~1.3s；配合聚焦策略（coarse-to-fine）常态 10-20 框 |
