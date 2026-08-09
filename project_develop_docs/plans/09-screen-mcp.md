# Plan: 09-screen-mcp — screen-mcp 引擎移植（vision 复用 src/ocr/）

> 创建日期: 2026-08-09 23:30
> 场景: screen 工具服务整体移植（08）的引擎侧子计划——src/screen-mcp/ 独立可 spawn 进程。vision 层复用 07 已移植 src/ocr/（同源双通道，不重复移植）。主计划见 `project_develop_docs/plans/08-screen-tools.md`。
> 状态：已完成（2026-08-09 全部验收达成；self-test 10/10 全过 + 全链路 smoke exit=0；对抗式审查见主计划 08 状态行，审查报告落盘 audits/2026-08-09-screen-tools-review.md）
> 关联 spec: `project_develop_docs/specs/modules/screen-mcp.md`
> 关联 design: `project_develop_docs/designs/screen-mcp.md`
> Blocked by: 08-screen-tools（消费层已就位，spawn 本引擎）——vision 依赖 07-ocr（已完成）

## 变更范围

**新增 `src/screen-mcp/`**（引擎，独立可 spawn）：
- `bin/screen-mcp.js` — CLI（help/mcp/self-test/perf/ffi-smoke）
- `src/index.ts` — 子命令分发（mcp/self-test/perf/ffi-smoke；删参考源 ocr-smoke 分支）
- `src/types.ts` — SCREEN_TOOLS（14 工具 schema）+ PerceiveResult/UiElement
- `src/mcp-server.ts` — 14 工具注册 + 感知链路（并行→合并→放大→diff→ROI）
- `src/self-test.ts` — runSelfTest（模型/推理/性能/原语/工具面）
- `src/cache.ts` — ScreenshotCache（指纹 16 条 + 行基线 + contentRect）
- `src/digest.ts` — 引擎侧 digestPerceive + trackProgress
- `src/win32/ffi.ts` — koffi 直调 user32/gdi32（窗口枚举/截图/输入）
- `src/win32/capture-session.ts` — GdiCaptureSession（会话复用 + 24H2 黑屏修复）
- `src/win32/ffi.smoke.ts` — 真实 koffi 冒烟
- `tests/smoke-screen-tools.mts` — 全链路真实冒烟（消费层→引擎）
- `README.md` — 模块认知

**改动**：
- `src/screen-mcp/types.ts` — 模块根 re-export（module-structure 要求）
- `src/test/run-all.ts` — 已注册 screen-tools 测试（08 计划，引擎无独立测试文件——vision 已被 ocr.test.ts 覆盖）
- `AGENTS.md` — 结构树补 `src/screen-mcp/`；移植节奏 08 段合并消费层+引擎
- `project_develop_docs/designs/README.md` — 索引补 screen 工具服务（08）
- `project_develop_docs/specs/project/check.config.json` — module-boundaries 登记 `screen-tools → screen-mcp` 禁止红线
- 依赖：koffi（^2.9.1 实装 2.16.3，顶层）——08 计划已装

**不改动**：src/ocr/（vision 复用不重复）；src/screen-tools/（消费层已就位）；src/openhands-tools/（平级）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含引擎）
- [x] `npm run test` 通过（原有测试不回归——引擎无独立测试，vision 覆盖在 ocr.test.ts）
- [x] `npm run check` 通过（module-structure：types.ts 存在；module-boundaries：screen-tools→screen-mcp 红线；no-user-path 零违规；workflow-completeness：三件套配套）
- [x] `npm run verify` 通过
- [x] 引擎 self-test 全绿：`node src/screen-mcp/bin/screen-mcp.js self-test`（10/10：模型就绪/引擎加载/批量推理/性能 496ms≤1s/确定性原语/工具面 14/win-ocr 可用）
- [x] ffi-smoke 全绿：`node src/screen-mcp/bin/screen-mcp.js ffi-smoke`（5/5 真实截图/枚举/输入）
- [x] smoke-screen-tools 全绿：`npx tsx src/screen-mcp/tests/smoke-screen-tools.mts`（exit=0：entry.ts → MCP 面 11 工具 → 真实 window_title）
- [x] 无盘符硬编码：`grep -rn "[A-Za-z]:[\\/]" src/screen-mcp/` 零命中
- [x] vision 复用：import src/ocr/（无复制 vision 文件）
- [x] 注册未接入（无 ToolRegistry 注册）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表——引擎形态/viscion 复用/进程边界/删 ocr-smoke 已登记）
- [x] 文档三件套一致（screen-mcp.md 三件套 + 主文档 screen-tools.md 引用）
- [x] 模块 README 同步（src/screen-mcp/README）
- [x] AGENTS.md 结构树 + 移植节奏同步（screen 工具服务 08 合并记录）
- [x] 坑记录分流（koffi 原生模块版本 2.16.3、venv 探测路径、进程边界、工具面 11 vs 14）

## 实施步骤（已执行）

### 步骤 1：复制 + vision import 适配
- [x] 复制 11 文件（bin/src/tests）
- [x] vision import `./vision/*` → `../../ocr/*`（paddle/win-ocr/merge/upscale/bmp/recognize——src/ocr 导出逐符号一致，只改路径）
- [x] env 统一：SCREEN_MCP_MODELS_DIR→OCR_MODELS_DIR；COMPUTER_USE_PROJECT_ROOT→OCR_PROJECT_ROOT
- [x] 删 ocr-smoke 分支（bin 分派 + src/index.ts 同步移除）

### 步骤 2：验证
- [x] typecheck 零错误（首轮 import 深度 + implicit-any 修正后清零）
- [x] self-test 10/10 全过（模型/venv 就绪）
- [x] ffi-smoke 5/5 全过（真实截图/枚举）
- [x] smoke-screen-tools exit=0（全链路）
- [x] 盘符 grep 零命中

### 步骤 3：集成
- [x] module-boundaries 红线（screen-tools→screen-mcp 禁止）——08 计划已登记
- [x] AGENTS.md / designs README 同步
- [x] `npm run verify` 全绿

## 回滚方案

- 引擎是独立目录，回退 = 删除 src/screen-mcp/ + AGENTS.md 树条目 + koffi 依赖（消费层 mock 测试不受影响）
