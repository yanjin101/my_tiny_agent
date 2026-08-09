# screen-mcp 设计（自研 screen MCP 引擎——GDI 截图 + Win32 FFI + 双通道感知）

> 创建日期: 2026-08-09 23:30
> 场景: screen 工具服务整体移植（08）的引擎侧——src/screen-mcp/ 独立可 spawn 进程，vision 复用 src/ocr/（07 已移植同源双通道）。主文档见 `project_develop_docs/designs/screen-tools.md`。
> 关联 spec: `project_develop_docs/specs/modules/screen-mcp.md`

## 目标终态

`src/screen-mcp/` 是独立可 spawn 的 screen MCP 引擎进程：消费层（src/screen-tools/）经 MCP stdio spawn `node bin/screen-mcp.js mcp`，引擎提供截图（koffi GDI）、感知（双通道复用 src/ocr/）、输入（鼠标/键盘/窗口）、窗口布局。14 个 screen_* 工具是工具面唯一事实源。

## 架构

```mermaid
graph TD
    SUB[消费层 src/screen-tools ScreenMcpBridge] -->|spawn node bin/screen-mcp.js mcp JSON-RPC stdio| BIN[bin/screen-mcp.js CLI]
    BIN -->|SCREEN_MCP_ROOT env| IDX[src/index.ts 子命令分发]
    IDX -->|mcp| MCP[src/mcp-server.ts 14 工具 + 感知链路]
    MCP -->|import 复用| OCR[src/ocr 双通道感知]
    MCP -->|import| CACHE[src/cache.ts 指纹缓存]
    MCP -->|import| DIG[src/digest.ts 引擎侧消化]
    MCP -->|koffi 直调| FFI[src/win32/ffi.ts user32/gdi32]
    FFI -->|截图/输入/窗口| OS[Win32 API]
    MCP -->|会话复用| CS[src/win32/capture-session.ts GdiCaptureSession]
    OCR -->|onnxruntime-node| MOD[模型 .mypi/models]
    OCR -->|spawn win-ocr.py| VENV[.mypi/ocr-venv winrt]
    IDX -->|self-test/perf/ffi-smoke| ST[src/self-test.ts + ffi.smoke.ts]
```

## 类型定义（先于实现）

```typescript
// src/screen-mcp/src/types.ts — 引擎类型单一事实源
export const SCREEN_TOOLS: ScreenToolSchema[];  // 14 工具 schema（11 暴露 + 3 内部原语）
export interface PerceiveResult {
  ok: boolean;
  window_focus: string;              // "fullscreen" / "window:<hwnd>" / "region:x,y,WxH"
  no_progress: boolean;              // 连续 3 次感知指纹相同 = 放弃信号
  consecutive_same: number;
  content_changed: boolean;          // 相对上次感知内容是否变化
  elements_count: number;
  ocr_count: number;
  blank_region: boolean;             // 空白区域检测（截图黑屏/无内容）
  win_ocr_lines?: number;            // Windows OCR 叠加行数
  errHits: string[];                 // 报错命中（前 5）
  texts: string[];                   // 关键文本（前 15）
  targets: Array<{ text: string; x: number; y: number; w: number; h: number }>;
  low_conf?: Array<{ text: string; x: number; y: number; w: number; h: number; conf: number }>;
  error?: string;
}
export interface UiElement { text: string; x: number; y: number; w: number; h: number; kind: string; source: "win" | "paddle"; conf?: number; }
```

## 关键机制（移植保留）

1. **工具面唯一事实源**：SCREEN_TOOLS 14 工具（引擎定义），消费层白名单过滤 11 个暴露——新增工具两处登记
2. **感知链路**：双通道并行（Paddle + win OCR）→ IoU 合并择优 → 自动放大（低置信区域 2x）→ 行级 diff 增量 OCR → ROI content
3. **GDI 会话复用**：capture-session（DC/位图会话复用，性能）+ Win11 24H2 BitBlt 黑屏修复（注册表 SwapEffectUpgradeEnable）
4. **确定性信号**：cache（指纹 16 条 + 行基线 + contentRect）+ digest（blank_region/low_conf/errHits）
5. **错误映射**：ERR_SCREEN_MCP_*（best-effort）
6. **进程边界**：独立 spawn（消费层经 JSON-RPC 调用，不 import）

## 边界与依赖

- **→ src/ocr/**：import 复用（允许，默认不拦）；module-boundaries 登记 `screen-tools → screen-mcp` 禁止（进程边界）
- **→ koffi**：Win32 FFI（顶层依赖 ^2.9.1）
- **→ Win32**：仅 Windows（ffi.ts 平台检查）
- **env**：SCREEN_MCP_ROOT（引擎根）；vision 层 OCR_*（复用）

## 验证策略

| 接缝 | 方式 | 依赖 |
|------|------|------|
| 引擎自测 | `node bin/screen-mcp.js self-test` | 真实引擎 + 模型 |
| FFI 冒烟 | `node bin/screen-mcp.js ffi-smoke` | 真实 koffi |
| 全链路 | `npx tsx tests/smoke-screen-tools.mts` | 真实引擎 + window-facts |
