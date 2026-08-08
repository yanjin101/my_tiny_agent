# Plan: Nuphus-MCP 集成（computer use 全面接入）

> 创建日期: 2026-08-03 12:35
> 场景: spec `nuphus-mcp.md` + design `nuphus-mcp.md` 落地——nuphus-mcp 作为 MCP server 接入 mypi（复用 mcp_call），感知+操作全走 nuphus（像素级），Windows-MCP 降级命令执行。目标：**零新增业务代码，纯配置 + 复用**。
> 状态: 已废弃（2026-08-08 归档）——被 screen-mcp 取代（computer-use-nuphus-cleanup 拍板"彻底弃用 nuphus MCP"，S11 后 NuphusBridge → ScreenMcpBridge 运行时替换）；保留留档

## Phase 2: mermaid-scan CLI（检测薄封装）

> Phase 1 之后，agent 解读元素表仍是手动（搜关键词）——封装成单一程序接口，agent 只声明意图（验证哪个文件），编排（打开+预览+激活+perceive+搜索）全进程序。这是研究报告 `2026-08-03-1127` 的"单一程序接口"结论落地。

### 目标

1. `mermaid-scan check --file <path>` 一个命令完成 mermaid 渲染报错检测闭环
2. CLI Harness 合规（help --json / JSON 输出 / 自测试）
3. 内部复用 mcp-client（nuphus perceive + windows 命令执行），零外部依赖

### 步骤

- **S1** `built-in-cli/mermaid-scan/` 包结构（bin/scan.js + src/scan-cli.ts + src/scan-cli.test.ts + package.json）
- **S2** 编排逻辑：PowerShell code 打开 → nuphus windows_list + activate（hwnd）→ windows Shortcut ctrl+shift+v → nuphus perceive → 搜 `Parse error|Expecting|error on line|unexpected`
- **S3** 输出 JSON：`{status, data: {file, duration_ms, mermaid_error: {found, lines, elements}, hint}}`
- **S4** 自测试命令（self-test：探活 nuphus/windows server）
- **S5** 文档：README + SKILL 更新（闭环改为调 mermaid-scan）+ check hint 更新
- **S6** 验证：npm run check / test / 端到端（复用 TEST SAMPLE 错误图）

### 验收

- [ ] `mermaid-scan check --file <实验文件>` 返回 `found=true` + 报错行（屏幕有报错时）
- [ ] 渲染正常时 `found=false`
- [ ] `help --json` 合规 + self-test 输出 JSON
- [ ] 测试全过 + check 全绿

## Phase 2b: capture 证据截图（区域截图）

> mermaid-scan check 找到报错元素后，需要"证据截图"——把报错区域从屏幕上截下来给人/工具核对。基于 perceive 元素表的 rect（OCR+YOLO 双重保障定位）→ `desktop_screenshot` region 局部截图。agent 只声明意图（`--text` 关键词），定位+截图全进程序。

### 目标

1. `mermaid-scan capture --text <关键词> [--out <path>]` 一个命令完成"屏幕上找元素 → 区域截图"
2. 默认输出 `.mypi/temp/capture-<ts>.bmp`（已 gitignore），`--out` 可自定义
3. CLI Harness 合规（help --json 含 capture / JSON 输出 / 错误码）

### 步骤

- **C1** `scan-cli.ts` 加 `captureRegion()`：perceive 元素表 → text 含关键词匹配 → rect 转 region `{x,y,width,height}` → `desktop_screenshot {region, path}` → JSON
- **C2** CLI 壳加 `capture` 分支 + HELP 注册；未命中返回 `found=false`（概率性可忽略），不抛错
- **C3** 测试：help 含 capture / capture 缺 `--text` → `ERR_INVALID_PARAMS`（真实截图动屏幕，不自动化测）
- **C4** README 更新（用法/编排流程图/错误码表）
- **C5** 验证：npm run check / npm test 全绿 + 端到端实测（check 报错 → capture 证据截图）

### 验收

- [ ] `capture --text "Parse error"` 命中时报错元素区域截图成功，返回 `{found: true, region, out_path}`
- [ ] 屏幕无匹配文本时 `found=false`（概率性，可忽略）
- [ ] `help --json` 含 capture + `--out` 自定义路径生效
- [ ] 测试全过 + check 全绿

## Phase 2 待办（后续）

- **YOLO 许可证复核**：当前用 onnx-community v2.0（AGPL-3.0）；如私有项目需干净许可，从 OmniParser v2 原版 .pt（MIT）自导出（成本 1-3 天，触发条件：确认 AGPL 不可接受时）

## 目标

1. nuphus-mcp 接入 config.toml，`mcp_call` 可调其工具
2. `desktop_perceive` 首次调用自动下载 PaddleOCR 模型，返回元素表
3. 端到端：Windows-MCP 打开+预览 → nuphus perceive → agent 检测 mermaid 报错
4. hwnd 精确窗口操作验证（无 loc/label 坑）
5. SKILL.md 更新（agent 闭环指引切换到 nuphus）

## 步骤

### Step 1: 安装 nuphus-mcp

- `npm install @nuphus/nuphus-mcp`（meta 包，自动装 win32-x64 二进制）
- 验证：`npx @nuphus/nuphus-mcp` 可启动（stdio server 进程能跑）

### Step 2: config.toml 配置

```toml
[mcp.servers.nuphus]
command = "npx"
args = ["@nuphus/nuphus-mcp"]
enabled = true
```

- 验证：`mcp_call({server:"nuphus", tool:"desktop_screen_size"})` 返回分辨率
- （Windows-MCP 配置不动——继续作为命令执行通道）

### Step 3: desktop_perceive 验证（PaddleOCR 通道）

- `mcp_call({server:"nuphus", tool:"desktop_perceive"})`
- 首次触发自动下载 PaddleOCR 模型（~14MB，hf-mirror/gitee）
- 验证返回 `{elements, ocr_count, yolo_available}`，YOLO 缺失时 `yolo_available=false`

### Step 4: 窗口/输入工具验证（hwnd 体系）

- `desktop_windows_list` → 拿 VS Code 窗口 hwnd
- `desktop_window_activate`（hwnd）→ 精确激活（对比 Windows-MCP App switch 切错窗口问题）
- `desktop_input`（hwnd 打字）→ 验证无 loc/label 坑

### Step 5: 端到端 mermaid 检测闭环

1. `mcp_call windows PowerShell {command: "code <实验文件>"}` 打开
2. `mcp_call windows Shortcut {shortcut: "ctrl+shift+v"}` 预览
3. `mcp_call nuphus desktop_perceive` → 元素表
4. 人工/agent 核对：元素表含 `Parse error` 相关 text（TEST SAMPLE 错误图）

### Step 6: SKILL.md 更新（computer-use skill）

- 闭环流程切换到 nuphus：Windows-MCP 只做打开文件/快捷键，nuphus perceive 检测
- 保留：能力边界（像素级 vs UIA）、概率性语义、失败处理（探活/2 次纪律）
- 更新：不再指引 uia-direct-probe.py 手动抓取（被 nuphus perceive 取代）

### Step 7: 验证

1. `npm run check` 全绿（config.toml 改动不破坏现有检查）
2. `npm test` 全过
3. 端到端手动验证（mermaid 报错可检测）+ 实测延迟记录（PaddleOCR 全屏延迟，供参考）
4. config.toml `[mcp]` 节注释说明三个 server 分工（nuphus 主/ windows 命令执行/ browser 浏览器）

## 验收标准

- [ ] `mcp_call` 调 nuphus `desktop_screen_size`/`desktop_perceive`/`desktop_window_list`/`desktop_input` 全通
- [ ] PaddleOCR 模型自动下载，元素表返回正常
- [ ] 端到端：屏幕上 mermaid 报错 → 元素表含报错文本 → 检测到
- [ ] hwnd 精确操作无 loc/label 坑
- [ ] `npm run check` + `npm test` 全绿
- [ ] 零新增业务代码（纯配置）

## 风险

- 模型下载依赖网络（首次）：失败则重试或预下载到 NUPHUS_MODELS_DIR
- nuphus 新项目稳定性：锁定版本；Phase 1 只做验证不改核心
- npx 启动 nuphus 的延迟/路径问题：如 npx 不可用改用 node <cli.js> 直接路径
