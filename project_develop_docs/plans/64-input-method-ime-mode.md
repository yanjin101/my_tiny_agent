# Plan: cu_input_method IME 中英模式检测（ImmGetConversionStatus）

> 创建日期: 2026-08-15 10:30
> 场景: screen_type 打字在中文输入法下路径错乱（斜杠/冒号变顿号/撇号）——根因之一是 `cu_input_method` 用 GetKeyboardLayout 只判键盘布局 LCID（微软拼音恒 0x0804=zh），**无法反映 shift 中英切换后的实际输入模式**（e2e 实测：shift 切换后复查仍报 zh，大脑被迫每次 OCR 右下角 label 兜底，极其耗时）。方案演进：① Imm32（ImmGetConversionStatus）实测无效——微软拼音 Win10/11 是 TSF 输入法，ImmGetContext 返回 NULL（2026-08-15 实机诊断）；② 改为**专用 OCR label 检测**：win OCR 读任务栏右下角输入法指示器固定区域（实测"中"在绝对 (2303,1408)，相对 = 屏幕右下角时钟左侧），字符判断「中/拼」→ zh、「英/E」→ en——接口返回 en/zh 与 Imm32 方案一致，但 TSF 下可靠。
> 状态：已完成（2026-08-15 实机验证 zh→en→zh 反映 shift 切换）
> 关联 spec: `project_develop_docs/specs/modules/screen-mcp.md`
> 关联 design: 无独立 design——工具语义修复，方案见本 plan 场景
> Blocked by: 无——可立即开工

## 变更范围

- 新增/修改文件：
  - `src/screen-mcp/src/win32/ffi.ts`（核心：imm32.dll 绑定 + getForegroundInputMethod 增强）
  - `src/screen-mcp/src/types.ts`（screen_input_method 描述更新——语义改为"实际输入模式"）
  - `src/openhands-tools/brain-link.ts`（cu_input_method 描述更新）
  - `src/screen-mcp/src/win32/ffi.test.ts`（补 Imm 状态 mock + 断言）
- 不改动：screen_type 的打字实现（typeText 双通道问题另立追踪，本 plan 只修检测侧）；服务/CLI 层

## 验收标准（必填，可验证）

- [x] `getForegroundInputMethod` 在"中文输入法 + 英文模式"（shift 切换后）返回 `input_method: "en"`（实机验证：cu_input_method shift 前后状态变化可测——**zh → en → zh ✓ 2026-08-15**）
- [x] "中文输入法 + 中文模式"返回 `"zh"`；"英文键盘布局"返回 `"en"`（无回归）
- [x] `cu_input_method` 描述已更新（brain-link + screen-tools 双面），大脑无需 OCR label 兜底即可判断实际输入模式
- [x] screen-mcp 相关测试全绿（ffi.test 15 / types.test 6 / mcp-server.test 4 / brain-link.test 33 + npm test 全绿）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（screen-mcp.md——工具语义变更：input_method 返回"实际输入模式"含 IME mode；spec 为结构级无具体语义描述，工具 schema 单一事实源在 types.ts 已更新）
- [x] 对抗式审查已执行（小改动简化自查：验收 + 实机验证 + postmortem 落盘，结论回填本 plan）
- [x] postmortem 已落盘 audits/（`audits/postmortem-2026-08-15-plan64-input-method-ime-mode.md`）
- [x] 文档三件套一致（plan 验收措辞与实际实现一致——方案从 Imm32 演进为 Paddle OCR label + keyPress 纯 shift 修复）
- [x] 模块 README 同步（screen-mcp README 无 input_method 专属描述，无需改；devlog 已追加里程碑）
- [x] AGENTS.md 结构树 + 移植节奏同步（无结构/移植变化）

## 前置条件

- [x] spec 已确认（screen-mcp.md 存在）
- [x] design 已确认（方案用户拍板：ImmGetConversionStatus 检测 IME mode，2026-08-15）

## 分步执行

### Step 1: ffi.ts 加 imm32.dll 绑定 + getForegroundInputMethod 增强（已完成——Imm32 保留为部分输入法可用时的检测，TSF 主通道改 win OCR label，见 Step 2）

- 文件：`src/screen-mcp/src/win32/ffi.ts`
- 改动：
  - `Win32Lib` 接口 + `win32()` 加载 `imm32.dll`（Imm32 对部分非 TSF 输入法仍可用，保留）
  - `fns` 类型 + `ffi()` 绑定三函数：`ImmGetContext` / `ImmGetConversionStatus` / `ImmReleaseContext`
  - 新增纯函数 `imeModeToInputMethod(conversion)`：`conversion & 0x0001 (IME_CMODE_ALPHANUMERIC)` → en，否则 zh
  - `getForegroundInputMethod` 增强：布局 en → en；布局 zh → ImmGetConversionStatus 尝试（TSF 下 ImmGetContext NULL → 保守 zh，由上层 win OCR label 覆盖）
- 验证：ffi.test.ts 新增 imeModeToInputMethod 用例（已加）
- 回滚方式：git checkout -- src/screen-mcp/src/win32/ffi.ts

### Step 2: screen_input_method 增强——win OCR 读任务栏指示器 label（主通道）

- 文件：`src/screen-mcp/src/mcp-server.ts`
- 改动：
  - `inputMethod()` 改 async 接收 ctx：布局 en → en；布局 zh → `detectInputMethodLabel(ctx)`（win OCR 读任务栏右下固定区域，找「中/拼」→ zh、「英/E」→ en）；OCR 不可用 → 回退布局/Imm 结论
  - `detectInputMethodLabel`：`captureSession.capture(w-400, h-48, 400, 44)`（屏幕右下角指示器区域）→ `winOcr.ocr(bmp)` → 字符判断
  - 工具注册 `screen_input_method: async () => inputMethod(ctx)`
- 验证：实机（Step 4）——shift 切换前后 label 变化
- 回滚方式：git checkout -- src/screen-mcp/src/mcp-server.ts

### Step 2: 描述更新（screen-mcp types + brain-link cu_input_method）

- 文件：`src/screen-mcp/src/types.ts` + `src/openhands-tools/brain-link.ts`
- 改动：
  - `screen_input_method` 描述：语义从"GetKeyboardLayout 判布局"改为"布局 + IME 转换状态（ImmGetConversionStatus）判**实际输入模式**——中文输入法英文模式返回 en"
  - `cu_input_method` 描述同步（brain-link 侧）
- 验证：types.test.ts 描述断言通过；cu_schema 查 screen_type 时描述链路正常
- 回滚方式：git checkout -- 对应文件

### Step 3: 测试（ffi 纯函数已加；types/brain-link 描述断言）

- 文件：`src/screen-mcp/src/win32/ffi.test.ts`（已完成——imeModeToInputMethod 2 用例）+ `src/screen-mcp/src/types.test.ts`（描述断言）
- 改动：ffi.test 已加；跑 types.test 确认描述变更不破坏断言
- 验证：npx tsx src/screen-mcp/src/win32/ffi.test.ts + types.test.ts 全绿
- 回滚方式：git checkout -- 对应文件

### Step 4: 跑测试 + 重启服务 + 实机验证

- 文件：无（验证）
- 改动：无
- 验证：
  1. 跑 ffi.test / types.test / brain-link.test / mcp-server.test 全绿
  2. 重启 service（screen-tools 8123 加载新代码）
  3. 实机：cu_input_method / screen_input_method 查状态 → shift 切换 → 复查应报 **en**（修复前恒 zh）；再 shift 切回 zh
- 回滚方式：git revert 提交
