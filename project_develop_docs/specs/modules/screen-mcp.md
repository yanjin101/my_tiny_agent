# Spec: screen-mcp（自研 screen MCP 引擎——GDI 截图 + Win32 FFI + 双通道感知）

> 创建日期: 2026-08-09 23:30
> 场景: 用户拍板"a 做好了这个工具完全可以开子agent让子agent粗糙的使用"（2026-08-09）——screen 工具服务整体移植（消费层 + 引擎），本 spec 为引擎侧（src/screen-mcp/）；vision 层复用 07 已移植 src/ocr/（双通道同源不重复移植）。主文档见 `project_develop_docs/specs/modules/screen-tools.md`（整体 spec/决策表）。

## 业务场景

引擎是 screen 工具服务的**执行端**：消费层（src/screen-tools/）经 MCP stdio spawn 本引擎，引擎提供截图（koffi GDI 直调 user32/gdi32）、感知（Paddle + win OCR 双通道，复用 src/ocr/）、输入（鼠标/键盘/窗口）、窗口枚举布局。14 个 screen_* 工具（11 暴露 + 3 内部原语）是工具面唯一事实源（消费层白名单过滤 11 个）。

## 功能范围

### 什么要做

- `src/screen-mcp/` 引擎（独立可 spawn 进程，`node bin/screen-mcp.js mcp`）
- `bin/screen-mcp.js` — CLI（help/mcp/self-test/perf/ffi-smoke）
- `src/mcp-server.ts` — 14 工具注册 + 感知链路（双通道并行 → IoU 合并 → 自动放大 → 行级 diff → ROI）
- `src/win32/ffi.ts` — koffi 直调 user32/gdi32（窗口枚举/截图 BitBlt+PrintWindow/输入 SendInput）
- `src/win32/capture-session.ts` — GdiCaptureSession（DC/位图会话复用 + Win11 24H2 黑屏修复）
- `src/cache.ts` — ScreenshotCache（指纹 16 条 + 行基线 + contentRect）
- `src/digest.ts` — 引擎侧 digestPerceive + trackProgress
- `src/types.ts` — SCREEN_TOOLS（14 工具 schema）+ PerceiveResult/UiElement
- `src/self-test.ts` — runSelfTest（模型/推理/性能/确定性原语/工具面/win-ocr）
- `src/win32/ffi.smoke.ts` — 真实 koffi 冒烟
- `tests/smoke-screen-tools.mts` — 全链路真实冒烟（消费层→引擎）
- **vision 复用**：import src/ocr/（PaddleOcr/WinOcrServer/merge/upscale/bmp/recognize——env 接 OCR_MODELS_DIR/OCR_VENV_PY/OCR_PROJECT_ROOT/OCR_MODEL_VERSION）

### 什么不做（Out of Scope）

- **vision 层重复移植**（src/ocr/ 已覆盖，同源不重复）
- **ocr-smoke 子命令**（参考源 ocr.smoke.ts 属 vision 自测，src/ocr 无对应——删分支）
- **消费层**（src/screen-tools/，见主 spec）
- **tool-service/mcp-config**（壳消费链路，不移植）
- **注册主 agent 工具面**（computer-use 未注册拍板延续）

## 约束

- **依赖方向**：src/screen-mcp/ → src/ocr/（允许，默认不拦）；不 import 其他业务模块
- **koffi**：顶层依赖 ^2.16.3（实装），Win32 FFI；win32/ 层仅 Windows（ffi.ts 平台检查）
- **env**：`SCREEN_MCP_ROOT`（引擎根，bin 设置）；vision 层 OCR_*（复用 src/ocr/ 既有）；临时目录 `{cwd}/.mypi/temp`
- **no-user-path**：无盘符硬编码（参考源 http-mcp 的盘符 fallback 已去除）
- **错误码**：ERR_SCREEN_MCP_*（TS 侧）；ERR_OCR_*（src/ocr 已用，不动）

## 核心决策（防决策走偏）

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| 引擎形态 | 源码目录 `src/screen-mcp/`（非独立 npm 包） | 项目顶层单包；import src/ocr 跨目录更简单；koffi 进顶层依赖 | §功能范围 |
| vision 复用 | import src/ocr/（不复制参考源 vision/） | 07 已移植同源双通道（env 已统一 OCR_*）；重复移植 = 双份维护 | §功能范围 |
| 与消费层边界 | 进程边界（spawn + JSON-RPC），消费层不 import 引擎 | 引擎独立可 spawn；module-boundaries 登记 screen-tools→screen-mcp 禁止 | §约束 |
| ocr-smoke | 删分支 | 属 vision 自测（src/ocr 无对应文件） | §Out of Scope |

## 测试接缝（Seam）

- **主接缝 1** = `node src/screen-mcp/bin/screen-mcp.js self-test`（真实引擎：模型就绪/批量推理/性能 ≤1s/确定性原语/工具面 14/win-ocr 可用）
- **主接缝 2** = `node src/screen-mcp/bin/screen-mcp.js ffi-smoke`（真实 koffi：截图/枚举/输入）
- **主接缝 3** = `npx tsx src/screen-mcp/tests/smoke-screen-tools.mts`（全链路：entry.ts → MCP 面 11 工具 → 真实 window_title）
- 全量验收 = `npm run verify`

## 接口定义

```typescript
// src/screen-mcp/src/types.ts（引擎 types 单一事实源）
export const SCREEN_TOOLS: ScreenToolSchema[];  // 14 工具（11 暴露 + 3 内部原语 screen_windows_list/screen_screen_size/screen_window_move）
export interface PerceiveResult {
  ok: boolean;
  window_focus: string;              // "fullscreen" / "window:<hwnd>" / "region:x,y,WxH"
  no_progress: boolean;              // 连续 3 次感知指纹相同 = 放弃信号
  consecutive_same: number;
  content_changed: boolean;          // 相对上次感知内容是否变化
  elements_count: number;
  ocr_count: number;
  blank_region: boolean;             // 感知区域空白/无内容
  win_ocr_lines?: number;            // Windows OCR 叠加行数（双通道感知）
  errHits: string[];                 // 报错命中（前 5）
  texts: string[];                   // 关键文本（前 15）
  targets: Array<{ text: string; x: number; y: number; w: number; h: number }>;
  low_conf?: Array<{ text: string; x: number; y: number; w: number; h: number; conf: number }>;
  error?: string;                    // ok:false 时附带
}
export interface UiElement { text: string; x: number; y: number; w: number; h: number; kind: string; source: "win" | "paddle"; conf?: number; }

// src/screen-mcp/src/mcp-server.ts
export function startMcpServer(): Promise<void>;  // stdio JSON-RPC MCP server

// src/screen-mcp/src/self-test.ts
export function runSelfTest(): Promise<CliResult>;  // 闭环验证
```

```bash
# 引擎 CLI（src/screen-mcp/）
node bin/screen-mcp.js mcp          # stdio MCP server（被消费层 spawn）
node bin/screen-mcp.js self-test    # 闭环验证
node bin/screen-mcp.js perf         # 性能基准
node bin/screen-mcp.js ffi-smoke    # 真实 koffi 冒烟
```

## 成功标准

- [ ] `npm run verify` 全过（typecheck/test/check 24 项）
- [ ] self-test 全绿（模型就绪/引擎加载/批量推理/性能 ≤1s/确定性原语/工具面 14/win-ocr 可用）
- [ ] ffi-smoke 全绿（真实截图/枚举/输入）
- [ ] smoke-screen-tools 全绿（真实 spawn → MCP 面 11 工具 → 真实 window_title）
- [ ] 无盘符硬编码：`grep -rn "[A-Za-z]:[\\/]" src/screen-mcp/` 零命中
- [ ] vision 复用：import src/ocr/（无复制 vision 文件）
- [ ] 注册未接入（无 ToolRegistry 注册）

## 待办/开放问题

- koffi 原生模块 node ABI 兼容性（装 2.16.3，self-test 已证可用）
- 引擎临时目录 `.mypi/temp`（已建）
- 工具面 11 vs 14 一致性（白名单过滤，smoke 断言）
