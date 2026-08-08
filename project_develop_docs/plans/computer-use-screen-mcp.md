# Plan: screen-mcp 自研 MCP 实现（TS 技术栈，替代 nuphus 桌面层）

> 创建日期: 2026-08-05 02:50
> 场景: spec S1-S7 + design 落地——自研 MCP（Paddle 批量推理 onnxruntime-node + Win32 koffi FFI + win OCR Python 子进程），性能目标：完整感知 4.8s → ≤1.5s。
> 状态：已完成（2026-08-05；6 步全落地。实测修正：批量仅 1.17x（batch=4 最优），性能核心 = coarse-to-fine 聚焦——区域感知 564ms vs nuphus 3.7s，6.6 倍。self-test 9 项 + 单测 24 项 + tsc + run-all + check 18 项全过）
> 2026-08-05 追加（v6 升级，spec S8）：模型 PP-OCRv4 → **PP-OCRv6_small**（PaddleX 官方 ONNX，实测 rec 8.4ms/框 vs v4 10.6ms 快 1.26x + batch 友好 + 屏幕准确率提升，官方 79.7% vs v5 68.1%；medium CPU 慢 3-4x 否决）。模型部署到项目 `.mypi/models` 下 `PP-OCRv6_small_det_onnx` 与 `PP-OCRv6_small_rec_onnx` 两个目录（各含 inference.onnx + inference.yml 内嵌 18708 字符字典），v4 保留回退。
> 2026-08-05 追加（S9 全并行双通道，design §4.1）：win OCR 与 Paddle v6 全图并行（Promise.all）+ IoU 区域择优（乱码率→完整性→长度）。实测并行 1039ms vs 串行 1673ms 快 38%。
> 2026-08-05 追加（**S10 准确率提升体系**，spec S10 + design §4.4/4.5/4.6）：① rec 置信度进择优（CTC top-1 softmax 概率，qualityScore 第一判据）② GB2312 一级 3755 字白名单乱码判断 ③ 聚焦自动放大（det 低响应/rec 低置信 → 2x 重识别）④ 合并文本相似度辅助对齐（Paddle 拆行 vs win 整行重复）⑤ 难例反馈（`low_conf` 进 digest + 落盘）。
> 2026-08-05 追加（**S8/S10 实证修正**）：复原验收（`tests/reconstruct-vscode.ts`，VSCode 真实窗口）发现 **v6_small 中文全面乱码 + conf 虚高**（`本文件写给` → `圩夜尕丏丮収夎`，conf 0.99；2x 放大救不了）→ **Paddle 默认回退 v4**（`SCREEN_MCP_MODEL_VERSION=v6` 可切回，中文复原 85-95% 字准）；择优 conf 加成 × (1-乱码率) 衰减（白名单压制虚高 conf）；`retryLowConf` 质量择优替换（放大分 > 原块分才替换，防高置信乱码顶替）。
> 2026-08-05 追加（**S8 根因修复，终态 v6 默认**）：调研（`research/2026-08-05-1139-screen-ocr-best-practice.md`）指出 v6 乱码疑为集成问题 → **根因确认 = `parseV6Dict` 两个 bug**：YAML 单引号转义 `''`→`'` 未处理 + `trim()` 吃掉全角空格 U+3000 → 字典 18708 从第 7 项起全错位。修复后字典与官方 `ppocrv6_dict.txt` 逐位 100% 一致（18708/18708），**v6 中文复原实测 ≥ v4**（`里面`/`禁止`/`协作开发` v4 错字 v6 全对）→ **恢复 v6 默认**（batch 友好 + 中文更优），`SCREEN_MCP_MODEL_VERSION=v4` 回退。新增 `parseV6Dict` 回归单测（61 项）。
> 关联 spec: `project_develop_docs/specs/computer-use/screen-mcp.md`
> 关联 design: `project_develop_docs/designs/computer-use/screen-mcp.md`

## 变更范围

**新增**（`mcp_service/mcp_tools/screen-mcp/` 自包含包）：
- `package.json` — @mypi/screen-mcp，deps: `onnxruntime-node` + `koffi` + `tsx`
- `mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js` — CLI 入口（help --json / mcp / self-test / perf）
- `mcp_service/mcp_tools/screen-mcp/src/index.ts` — 命令分发
- `mcp_service/mcp_tools/screen-mcp/src/mcp-server.ts` — stdio MCP server（11 个 screen_* 契约）
- `src/types.ts` — 工具契约 + 内部类型（对齐 `openhand_service/tools/types.ts`）
- `mcp_service/mcp_tools/screen-mcp/src/vision/paddle.ts` / `detect.ts` / `recognize.ts` / `win-ocr.ts` / `merge.ts` — Paddle 引擎 + 双通道
- `mcp_service/mcp_tools/screen-mcp/src/win32/ffi.ts` / `screenshot.ts` / `window.ts` / `input.ts` / `layout.ts` — koffi FFI 原语
- `mcp_service/mcp_tools/screen-mcp/src/digest.ts` / `cache.ts` / `self-test.ts` — 感知消化 + 缓存 + 闭环验证
- `mcp_service/mcp_tools/screen-mcp/tests/*.test.ts` — 单测
- `tsconfig.json` — 独立编译配置

**修改**：
- `package.json`（根）— workspaces 或 check 配置登记新包（按 check 要求）
- `test/run-all.ts` — 注册 screen-mcp 单测（如 check 要求集中注册）

**不改动**：
- `openhand_service/` 现有消费层（MCP 协议不变，工具名对齐，接入在验证阶段确认零改动或最小改动）
- nuphus 模型文件（复用 `$APPDATA/Nuphus/models`，不复制）

## 前置条件

- [x] spec S1-S7 已定稿（2026-08-05 用户拍板：TS 技术栈 + onnxruntime-node/koffi/Python 边界）
- [x] design 已确认（§2 技术栈 / §4 感知流水线 / §5 Win32 原语 / §6 工具面 / §7 性能目标）
- [x] 冒烟验证：onnxruntime-node 1.20.1 加载 PP-OCRv4 成功，rec 动态 batch ✅（batch=1→13ms，batch=4→39ms），det 960²→163ms / 480²→31ms
- [ ] koffi 加载 user32.dll 冒烟（Windows 环境验证 FFI 函数声明可行）——Step 2 前

## 分步执行

### Step 1: 包骨架 + CLI + 模型解析
- 文件：`package.json` / `mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js` / `mcp_service/mcp_tools/screen-mcp/src/index.ts` / `mcp_service/mcp_tools/screen-mcp/src/types.ts` / `mcp_service/mcp_tools/screen-mcp/src/vision/paddle.ts`（模型目录解析优先级：`SCREEN_MCP_MODELS_DIR` → `$APPDATA/Nuphus/models` → 项目运行时目录内 models 部署位）
- 改动：包初始化 + `help --json` 输出（子命令：mcp / self-test / perf）+ 模型路径解析 + onnxruntime-node 加载冒烟（det/rec session 创建）
- 验证：`node mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js help --json` 输出 JSON；session 加载无错

### Step 2: Win32 FFI 原语（先 window 后 input）
- 文件：`mcp_service/mcp_tools/screen-mcp/src/win32/ffi.ts` / `screenshot.ts` / `window.ts` / `input.ts` / `layout.ts`
- 改动：
  - `ffi.ts`：koffi 声明 user32/gdi32 函数（EnumWindows/GetWindowTextW/GetWindowRect/SetForegroundWindow/SetWindowPos/BitBlt/PrintWindow/GetSystemMetrics/SendInput/keybd_event）
  - `window.ts`：窗口枚举/标题/激活（前台校验重试 ≤2）——先做，单测真实窗口
  - `screenshot.ts`：BitBlt 区域截图 / PrintWindow 窗口截图（BMP 落盘 + 高 DPI 感知声明）
  - `input.ts`：SendInput 鼠标/键盘 + 热键
  - `layout.ts`：SetWindowPos 布局 + 移出屏幕（x:-32000）
- 验证：单测（真实窗口枚举/标题/激活；截图落盘可读）；非 win32 平台明确报错

### Step 3: Paddle 感知引擎（批量推理，核心）
- 文件：`mcp_service/mcp_tools/screen-mcp/src/vision/detect.ts` / `recognize.ts` / `merge.ts`
- 改动：
  - `detect.ts`：det 预处理（resize + 归一化）+ 后处理（bitmap 阈值 0.3 + 连通域步长 4 + min_area 100 + scale 映射，兼容 Case 1 `(N,6)` 与 Case 2 `(1,1,H,W)`）
  - `recognize.ts`：rec 预处理（48×320 + bilinear + 归一化 + 右补零）→ 批量合成 `[N,3,48,320]` → 一次 run → CTC 解码（blank_id=0 / space_id=last / 去重合并）
  - `merge.ts`：双通道合并（win 优先 + Paddle 补 + 去重）
- 验证：单测（det 后处理用构造 bitmap 断言框数/坐标；CTC 用 mock 输出断言解码；合并去重）；**真实图对比 nuphus 同图识别文本一致或更优**

### Step 4: 感知消化 + 缓存 + 工具面
- 文件：`mcp_service/mcp_tools/screen-mcp/src/digest.ts` / `cache.ts` / `mcp-server.ts`
- 改动：
  - `digest.ts`：元素表 → 消化摘要（texts/targets/errHits/content_changed/no_progress）+ 确定性信号（指纹 Map，连续 3 次相同放弃，对齐现有 digest.ts）
  - `cache.ts`：截图缓存（hwnd+尺寸+指纹；区域坐标+指纹；变化即失效）
  - `mcp-server.ts`：stdio server 注册 11 个 screen_* 工具（对齐 `openhand_service/tools/types.ts` 契约 + `openhand_service/tools/win-ocr.ts` 路径解析复用）
- 验证：单测（digest 信号 / cache 命中失效 / mcp-server 工具清单）

### Step 5: self-test + perf 闭环验证
- 文件：`mcp_service/mcp_tools/screen-mcp/src/self-test.ts`
- 改动：固定测试图（VS Code 窗口 220 框场景）断言：① 性能（全图 ≤0.5s / 聚焦 ≤1.0s / 合并 ≤1.5s）② 中文准确率（与 nuphus 同图对比）③ 确定性原语独立可用（OCR 故障时 window 原语仍返回）④ 工具面 11 契约
- 验证：`node mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js self-test` 全过

### Step 6: 注册 + 规范验证
- 文件：`test/run-all.ts`（注册单测）、根 `package.json`（scripts/workspaces 按 check 要求）
- 验证：`npx tsx test/run-all.ts` 全过 + `npm run check` 全过

## 验证（闭环：检查所有原始目标）

1. 性能：全图感知 ≤0.5s / 区域聚焦 ≤1.0s / 完整感知 ≤1.5s（对照 nuphus 4.8s，≥3 倍）
2. 准确率：中文 Paddle 与 nuphus 同图对比一致或更优；英文/文件名 win OCR 保持当前水平
3. 确定性原语：窗口标题/布局/激活不依赖 OCR，OCR 故障时仍可用
4. MCP 兼容：11 个 screen_* 契约全覆盖，`openhand_service/` 接入零改动或最小改动
5. 离线自包含：模型本地加载，无外部服务依赖
6. 单测 + self-test 全过；`npm run check` 18 项 0 错误

## S10 变更范围（准确率提升体系）

**修改**（`mcp_service/mcp_tools/screen-mcp/`）：
- `mcp_service/mcp_tools/screen-mcp/src/vision/recognize.ts` — CTC 解码带出置信度（返回 `{ text, conf }`，conf = top-1 softmax 概率）
- `mcp_service/mcp_tools/screen-mcp/src/vision/paddle.ts` — `ocrRgba` 组装 `OcrBlock` 时携带 `conf`
- `mcp_service/mcp_tools/screen-mcp/src/types.ts` — `OcrBlock`/`UiElement` 加 `conf?: number`；`PerceiveResult` 加 `low_conf`（conf < 0.6 列表）
- `mcp_service/mcp_tools/screen-mcp/src/vision/gb2312.ts`（**新增**）— GB2312 一级 3755 常用字数据（内嵌常量，~11KB，不引入依赖）
- `mcp_service/mcp_tools/screen-mcp/src/vision/upscale.ts`（**新增**）— S10 自动放大纯函数（scaleRgbaNearest / unionLowConfBox，无 Win32 依赖可单测）
- `mcp_service/mcp_tools/screen-mcp/src/vision/merge.ts` — qualityScore 升级（置信度第一判据 + GB2312 白名单乱码率）+ 行合并 + 归一化文本相似度辅助匹配
- `mcp_service/mcp_tools/screen-mcp/src/mcp-server.ts` — `perceiveFull`/`perceiveRegion` 自动放大（第一轮 conf < 阈值 → 区域 2x 重识别 → 替换低置信块）
- `mcp_service/mcp_tools/screen-mcp/src/digest.ts` — `LOW_CONF_THRESHOLD` + `collectLowConf` + `low_conf` 进 digest 摘要
- `mcp_service/mcp_tools/screen-mcp/tests/vision.test.ts` — 单测更新（置信度带出 / GB2312 乱码判定 / 行合并 / 放大纯函数 / low_conf）

**不改动**：MCP 工具契约（11 个 screen_* 不变）；`openhand_service/` 消费层；模型文件。

## S10 分步执行

### Step 1 (P0.1): rec 置信度带出
- 文件：`mcp_service/mcp_tools/screen-mcp/src/vision/recognize.ts` / `mcp_service/mcp_tools/screen-mcp/src/vision/paddle.ts` / `mcp_service/mcp_tools/screen-mcp/src/types.ts`
- 改动：`ctcDecodeWithConf` 新增（ctcDecode 原签名保留），`recognizeBatch` 返回 `{ text, conf }[]`；conf = 每时间步 top-1 概率的均值（CTC 去重后的字符位置取平均，更接近"整词置信"）；`OcrBlock.conf`；`UiElement.conf`（win 侧无 → undefined，merge 时中性不参与置信比较）
- 验证：单测 mock 输出断言 conf 计算（高/低置信两种输出）；现有测试文本断言不变（argmax 路径零改动）

### Step 2 (P0.2): GB2312 一级字表白名单
- 文件：`mcp_service/mcp_tools/screen-mcp/src/vision/gb2312.ts`（新增）/ `mcp_service/mcp_tools/screen-mcp/src/vision/merge.ts`
- 改动：乱码率 `garbageRatio` 从"Unicode 区段"升级为"白名单"——字符 ∈ {GB2312 一级 3755 字, ASCII 可见, 全角符号, 中文标点/空格} 才算合法；`玱圩弁叔浃衍` 型合法罕见 CJK 判为疑似乱码
- 验证：单测断言 `玱圩弁叔浃衍` garbageRatio 高、`现在agent` 低；现有乱码断言不回归

### Step 3 (P1.4): 合并行合并 + 文本相似度辅助对齐
- 文件：`mcp_service/mcp_tools/screen-mcp/src/vision/merge.ts`
- 改动：`lineMergePaddle`（y 中心对齐 + x 相邻 → 拆行合并）+ `normalizeText`（去空格/全角转半角/小写）；匹配算法 IoU（>0.2）第一轮，无匹配时归一化文本包含（拆行碎片 vs win 整行）确认；Paddle 拆两行 vs win 一行 → 合并择优，消除重复
- 验证：单测构造"Paddle 两框 = win 一行"场景断言无重复 + 合并文本含两段

### Step 4 (P1.3): 聚焦自动放大
- 文件：`mcp_service/mcp_tools/screen-mcp/src/vision/upscale.ts`（新增）/ `mcp_service/mcp_tools/screen-mcp/src/mcp-server.ts`
- 改动：`scaleRgbaNearest`/`unionLowConfBox` 纯函数（upscale.ts）；`ocrUpscaledScreen`/`retryLowConf`（mcp-server.ts）：第一轮 conf < 0.6 块并集 + 10% padding → 屏幕区域截图 2x 放大 → 重跑 det+rec → 低置信块替换（坐标按缩放比还原）
- 验证：单测（放大纯函数：尺寸/像素复制/clamp）；放大仅按需（低置信块少），不阻塞主链路

### Step 5 (P2.5): 难例反馈
- 文件：`mcp_service/mcp_tools/screen-mcp/src/digest.ts` / `mcp_service/mcp_tools/screen-mcp/src/types.ts`
- 改动：`LOW_CONF_THRESHOLD = 0.6` + `collectLowConf`（paddle 源 conf < 阈值，上限 10）+ `PerceiveResult.low_conf` 进摘要；`texts` 摘要不变
- 验证：单测断言低置信块进 low_conf 列表、阈值边界（严格小于）

### Step 6: 单测 + 规范验证
- 文件：`mcp_service/mcp_tools/screen-mcp/tests/vision.test.ts` / `test/run-all.ts`
- 验证：screen-mcp 单测全过（28 → 54 项）+ `npx tsx test/run-all.ts` 全过 + `npm run check` 全过 + self-test

## S10 验证（闭环）

1. **准确率**：① 同一测试图择优结果不劣于 S9（回归）；② 罕见 CJK（`玱圩弁叔浃衍`）判疑似；③ 拆行场景无重复文本；④ 低置信块 conf < 0.6 进 low_conf
2. **性能不劣化**：主链路无放大时延（放大仅按需）；并行耗时基线不变（1162ms 参考）
3. **兼容**：11 个 screen_* 契约不变；`UiElement.conf` 可选字段不破坏现有消费方
4. 单测 + run-all + check 全过

## S11 变更范围（消费层替换：nuphus → screen-mcp，architecture D7）

**修改**：
- `mcp_service/mcp_tools/screen-mcp/src/mcp-server.ts` — 补 `screen_windows_list`/`screen_screen_size`/`screen_window_move` 3 个工具（复用 listWindows/getScreenSize/setWindowPos）
- `mcp_service/mcp_tools/screen-mcp/src/types.ts` — SCREEN_TOOLS 补 3 个 schema（14 个工具，对齐 nuphus desktop_* 返回形状）
- `mcp_service/mcp_tools/screen-mcp/tests/vision.test.ts` — 新工具单测（windows_list 字段/visible 过滤/screen_size/window_move 调用）
- `openhand_service/tools/nuphus.ts` — `NuphusBridge` → `ScreenMcpBridge`（spawn screen-mcp.js + `desktop_*`→`screen_*` 映射表 + keys 格式适配），保留 `NuphusBridgeError` 错误码（`ERR_NUPHUS_*` 保留或映射 `ERR_SCREEN_MCP_*`）
- `openhand_service/tools/digest.ts` — `digestPerceive` 一体化：分步 API（截图→perceive→双通道→digest）改直接调 `screen_perceive`/`screen_perceive_region`，删本地截图落盘/winOcr 双通道/extractPerceive/mergeOcrTexts，保留签名与 PerceiveResult
- `openhand_service/tools/screen-tools.test.ts` — digest 一体化 + bridge 映射单测

**不改动**：dispatch.ts / layout.ts 编排逻辑（cmdAct fallback、滚动等待）；server.ts `SCREEN_TOOLS` 契约（11 个 screen_* 不变）；`openhand_service/tools/types.ts` 返回类型。

## S11 分步执行

### Step 1: screen-mcp 补 3 个确定性工具
- 文件：`mcp_service/mcp_tools/screen-mcp/src/mcp-server.ts` / `types.ts` / `tests/vision.test.ts`
- 改动：`screen_windows_list`（listWindows → `{windows:[{hwnd,title,rect:{x,y,width,height},visible}]}`，过滤不可见）、`screen_screen_size`（getScreenSize → `{width,height}`）、`screen_window_move`（setWindowPos，x/y 可为 -32000 移屏外）；SCREEN_TOOLS 补 schema
- 验证：单测（windows_list 形状/过滤、screen_size 数值、window_move 调 setWindowPos mock）

### Step 2: ScreenMcpBridge（替换 NuphusBridge）
- 文件：`openhand_service/tools/nuphus.ts`
- 改动：spawn `mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js`（mcp 模式）+ McpClient；`call(desktop_*, args)` 内部映射（见 design §6.1 表）：activate→act、input hotkey→hotkey（keys 数组→逗号串，pageup/pagedown 键名兼容）、input type→type、click→click、windows_list/screen_size/window_move 透传；错误映射 `ERR_NUPHUS_*` → `ERR_SCREEN_MCP_*`（保留错误码前缀以兼容调用方）
- 验证：单测（映射表逐项断言工具名/参数/返回值）

### Step 3: digestPerceive 一体化
- 文件：`openhand_service/tools/digest.ts` / `screen-tools.test.ts`
- 改动：region → `screen_perceive_region {x,y,width,height}`；窗口 → `screen_perceive {target_hwnd}`；全屏 → `screen_perceive {}`；返回透传 screen-mcp 的 PerceiveResult（no_progress/content_changed/errHits/low_conf 均来自引擎层）；删本地 trackProgress 调用？——**保留**（消费层指纹是动作确认信号，与 screen-mcp 引擎层并存但职责不同：引擎层=感知质量，编排层=动作确认；两处 trackProgress 用同一 focus key 会双计数——**decision：消费层不再调 trackProgress，直接用 screen-mcp 返回的 no_progress/content_changed**，避免双计数）
- 验证：单测（digestPerceive mock bridge 返回 → 断言透传；region/窗口/全屏三路径）

### Step 4: 验证 + 注册
- 文件：`test/run-all.ts`（如需要）
- 验证：screen-mcp 单测全过 + run-all 全过 + `npm run check` 全过；端到端冒烟：ScreenMcpBridge 拉起 screen-mcp → `screen_perceive` 返回摘要 + `screen_windows_list` 返回窗口

## S11 验证（闭环）

1. 消费层 dispatch/layout 编译零改动（除 digest.ts）——`git diff --stat` 确认
2. `screen_perceive` 端到端返回完整 PerceiveResult（含 no_progress/content_changed/errHits/low_conf）
3. `screen_windows_list` 返回窗口数组（cmdAct fallback/layout verify 依赖）
4. `screen_act`/`screen_click`/`screen_hotkey`/`screen_type` 经 bridge 正常调用
5. 单测 + run-all + check 全过；nuphus 依赖移除（package.json @nuphus 平台包不再需要——验证后清理）

## 风险与应对

| 风险 | 应对 |
|------|------|
| screen-mcp 无窗口句柄传递模式（MCP stdio）与 nuphus 不同 | McpClient 复用现有；`screen_act` 前台校验重试已在 screen-mcp 内置（对齐 nuphus 行为） |
| `desktop_input` keys 格式差异（数组 vs 逗号串） | bridge 层适配（Step 2 单测覆盖 pageup/pagedown/enter/tab） |
| digest 双 trackProgress 双计数 | Step 3 决策：消费层直接用 screen-mcp 信号，不双计数 |
| screen-mcp 进程生命周期（lazy 拉起/close kill） | 复用 NuphusBridge 现有 ensureReady/close 结构 |
