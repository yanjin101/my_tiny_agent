# Plan: 07-openhands-ocr — OCR 感知引擎（双通道：TS Paddle + Python winrt）

> 创建日期: 2026-08-09 06:40
> 场景: 用户拍板"移植这套 OCR 工具，按本项目标准来"（2026-08-09）——参考源 OCR 链路（win-ocr.py + vision 层 Paddle 引擎 + 双通道合并）已实现并优化，实测可用。移植为独立感知引擎 `src/ocr/`。
> 状态：已完成（2026-08-09 全部验收标准达成；对抗式审查 agent-15 1🔴+5🟡+7💭 + agent-16 3🔴+5🟡+5💭 已处置，审查报告落盘 audits/2026-08-09-openhands-ocr-review.md）
> 关联 spec: `project_develop_docs/specs/modules/ocr.md`
> 关联 design: `project_develop_docs/designs/ocr.md`
> Blocked by: 无——可立即开工（独立引擎，不依赖其他模块）

## 变更范围

**新增**（`src/ocr/` 独立感知引擎模块）：
- `types.ts` — OcrBlock/WinOcrLine/WinOcrResult/PaddleOcrOptions/WinOcrServerOptions（单一事实源）
- `paddle.ts` — PaddleOcr 引擎（模型解析 + det/rec session + 批量推理 + **parseV6Dict 原样移植**）
- `detect.ts` / `recognize.ts` / `bmp.ts` / `upscale.ts` / `gb2312.ts` — det 前后处理 / rec 批量+CTC / BMP 解码 / 2x 放大 / GB2312 字表
- `win-ocr.ts` — WinOcrServer（lazy 拉起/队列串行/崩溃自愈/P:F: 协议）+ winOcrImage/winOcrImageAsync
- `merge.ts` — mergeOcrTexts / qualityScore / lineMergePaddle（双通道合并择优）
- `win-ocr.py` — Windows.Media.Ocr 封装（一次性 + --serve 常驻，engine_cache）
- `ocr.test.ts` / `win-ocr.test.ts` — 纯函数单测（含 parseV6Dict 坑位测试）+ WinOcrServer mock + win-ocr.py 真实冒烟
- `README.md` — 模块认知

**改动**：
- `package.json` — dependencies 加 `onnxruntime-node@1.20.1`（Paddle 本地推理，原生模块）
- `src/test/run-all.ts` — 注册 ocr 测试
- `AGENTS.md` — 结构树补 `src/ocr/`；移植节奏补 07
- `project_develop_docs/designs/README.md` — 索引补 07
- 环境：venv（`.mypi/ocr-venv/`，装 winrt 3.2.1）+ 模型（`.mypi/models/PP-OCRv6_small_{det,rec}_onnx/`，从参考源复制）

**不改动**：`src/` 其他模块（ocr 零依赖）；screen_* 工具面（mcp-server.ts，后续）；截图 FFI（koffi，外设）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含新模块）
- [x] `npm run test` 通过（ocr.test.ts + win-ocr.test.ts 全绿 + 原有测试不回归）
- [x] `npm run check` 通过（module-structure：src/ocr/types.ts 存在；no-user-path 零违规）
- [x] `npm run verify` 通过（含 verify:decouple / verify:store 断言）
- [x] ocr.test.ts 全绿：mergeOcrTexts（IoU 匹配/择优/不重叠保留）/ qualityScore（conf/乱码率/完整性/长度）/ lineMergePaddle / **parseV6Dict 坑位测试（单引号转义 `''` + 全角空格 U+3000）**
- [x] win-ocr.test.ts 全绿：WinOcrServer mock spawn（队列串行/崩溃自愈/P:F: 协议）+ **win-ocr.py 真实 OCR 冒烟**（生成测试图 → 识别 → 断言文本，参考源实测 139ms）
- [x] Paddle 通道真实推理冒烟：`PaddleOcr.create()` + ocrRgba 对测试图返回非空文本（模型就绪后）
- [x] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]\|homedir\|APPDATA" src/ocr/` 无命中（豁免：测试文件内字体路径 / homedir()/APPDATA 函数与 env 访问——与 check no-user-path 语义一致）
- [x] src/ocr/ 零依赖（不 import openhands-client/其他业务模块）
- [x] 注册未接入（无 ToolRegistry 注册）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表——onnxruntime-node 新增/venv 新建/模型 .mypi/parseV6Dict 原样移植已登记）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（src/ocr/README 结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步（openhands-ocr 07 已移植）
- [x] 坑记录分流（审查报告/已知坑——parseV6Dict 坑位）

## 前置条件

- [x] spec 已确认（`specs/modules/ocr.md`——vision 引擎层 + 双通道 + 不注册拍板）
- [x] design 已确认（`designs/ocr.md`）

## 分步执行

### Step 1: 基础件（types.ts + win-ocr.py + 依赖环境）
- 文件：`src/ocr/types.ts`、`src/ocr/win-ocr.py`、package.json、venv
- 改动：types.ts 按 design；win-ocr.py 参考源完整复制（已验证可用）；package.json 加 onnxruntime-node；venv 创建装 winrt（走代理 <PROXY_PORT>）
- 验证：`python win-ocr.py <测试图>` 真实识别（参考源实测 139ms）
- 回滚：`git revert <commit>`

### Step 2: Paddle 通道（paddle/detect/recognize/bmp/upscale/gb2312）
- 文件：`src/ocr/paddle.ts`、`detect.ts`、`recognize.ts`、`bmp.ts`、`upscale.ts`、`gb2312.ts`
- 改动：参考源 vision 层照搬（含 **parseV6Dict 原样移植**）；模型目录 env 注入（OCR_MODELS_DIR）
- 验证：typecheck + `PaddleOcr.create()` 冒烟（模型就绪）
- 回滚：`git revert`

### Step 3: win 通道 + 合并（win-ocr.ts + merge.ts）
- 文件：`src/ocr/win-ocr.ts`、`merge.ts`
- 改动：WinOcrServer（lazy/队列/自愈/P:F:）+ mergeOcrTexts/qualityScore/lineMergePaddle（照搬）
- 验证：typecheck
- 回滚：`git revert`

### Step 4: 测试（ocr.test.ts + win-ocr.test.ts + run-all 注册）
- 文件：`src/ocr/ocr.test.ts`、`win-ocr.test.ts`、`src/test/run-all.ts`
- 改动：纯函数单测（merge/qualityScore/parseV6Dict 坑位）+ WinOcrServer mock + win-ocr.py 真实冒烟；run-all 注册
- 验证：`npm run test` 全绿
- 回滚：`git revert`

### Step 5: 文档同步 + 闭环验证 + 对抗式审查
- 文件：`src/ocr/README.md`、`AGENTS.md`、`designs/README.md`
- 改动：README/结构树/索引同步；跑全量 verify；建 openhandsocr-reviewer + doc-reviewer；开对抗式审查（new 实例）
- 验证：verify 全过；验收标准逐条核对；🔴 修复、🟡/💭 落盘 audits/
- 回滚：无（验证失败 → 修复后重跑）
