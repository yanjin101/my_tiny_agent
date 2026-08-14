# Plan: 56-brain-observe — 大脑只读观察工具（眼睛）

> 创建日期: 2026-08-15 04:40
> 场景: 端到端复测暴露大脑盲操作（输入法/路径不先确认）——无同步观察通道。用户拍板给大脑装眼睛（小脑能看的大脑也能看）：brain-link 加 cu_observe（只读感知）+ cu_input_method（输入法检测）。
> 状态：已完成（2026-08-15 收尾——实施 + 审查（1🔴2🟡 修复）+ postmortem + verify 全绿）
> 关联 spec: `project_develop_docs/specs/computer-use/brain-observe.md`
> 关联 design: `project_develop_docs/designs/computer-use/brain-observe.md`
> Blocked by: 无——可立即开工（55 已完成）

## 变更范围

- **新增/修改文件**：
  - `src/screen-mcp/src/win32/ffi.ts`——getForegroundInputMethod（GetWindowThreadProcessId + GetKeyboardLayout + LCID 判定）
  - `src/screen-mcp/src/types.ts` + `mcp-server.ts`——新增 `screen_input_method` 工具
  - `src/screen-tools/types.ts`——EXPOSED_TOOL_NAMES +screen_input_method；OBSERVE_TOOL_NAMES 导出
  - `src/screen-tools/` 分发——screen_input_method 路由
  - `src/openhands-tools/brain-link.ts`——cu_observe + cu_input_method（工具面 5→7）
  - `src/openhands-tools/brain-link.test.ts`——cu_observe/cu_input_method 断言
  - `src/openhands-tools/README.md` + `agent.md`——工具面同步
- **不改动**：EXPOSED_TOOL_NAMES 既有 13 个（screen_input_method 是新增第 14）、cu_act 行动通道、e2e-mcp/brain-save、引擎感知逻辑、小脑工具面白名单语义（+1 个感知类）

## 验收标准（必填，可验证）

- [x] cu_observe 只读通道工作：大脑直接查 screen-tools 感知类工具（同步返回，不经 cu_act→注入）
- [x] 感知类 6 工具大脑可见（perceive/region/title/list/size/input_method）——与 cu_act 同源引擎
- [x] 操作类工具经 cu_observe 不可达（白名单拒绝，ERR_OPENHANDS_TOOLS_OBSERVE）——大脑只决策不下手
- [x] cu_input_method 返回输入法状态（en/zh + hwnd + window_title）——毫秒级零 OCR
- [x] brain-link.test.ts / screen-tools 单测全绿；npm run check --strict / npm test / npm run verify 全绿
- [x] 无新依赖、无 screen-mcp import 进入 openhands-tools（module-boundaries 通过）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策表/成功标准——🔴-1 修复：Out of Scope 13→14 + 功能范围 5→6，spec 与实现一致）
- [x] 对抗式审查已执行（审查报告落盘 `audits/2026-08-15-brain-observe-review.md`——1🔴2🟡 已修 + 结论回填）
- [x] postmortem 已落盘 audits/（`audits/2026-08-15-brain-observe-postmortem.md` + 坑 `devlogs/2026-08-15-pit96-97-plan56-review.md`——先审查后复盘成对）
- [x] 文档三件套一致（spec/design/plan 统一到实施边界版）/ 模块 README 同步（openhands-tools 工具表 5→7 + screen-tools 14 + screen-mcp 15）/ AGENTS.md 结构树（本 plan 不新增模块，无结构树改动）

## 前置条件

- [x] spec 已确认（2026-08-15 用户拍板：小脑能看的大脑也能看 + 操作类仍小脑 + 输入法大脑自己看）
- [x] design 已确认（2026-08-15 check --strict EXIT=0）

## 分步执行

### Step 1: screen-mcp 引擎——ffi.getForegroundInputMethod + screen_input_method 工具
- 文件：`src/screen-mcp/src/win32/ffi.ts` + `src/screen-mcp/src/types.ts` + `src/screen-mcp/src/mcp-server.ts`
- 改动：① ffi.ts 加 getWindowThreadProcessId/getKeyboardLayout koffi 声明 + getForegroundInputMethod（GetForegroundWindow → GetWindowThreadProcessId → GetKeyboardLayout → LCID 低 16 位判定 en/zh；无前台窗口 null）；② types.ts SCREEN_TOOLS 加 screen_input_method（description 注明毫秒级零 OCR + en/zh 语义）；③ mcp-server.ts 注册（对齐 screen_screen_size 无参模式）
- 验证：ffi 单测（mock LCID 值断言 en/zh/null）；`npx tsx src/test/run-all.ts --only screen-mcp`
- 回滚：git revert

### Step 2: screen-tools 暴露 screen_input_method + OBSERVE_TOOL_NAMES
- 文件：`src/screen-tools/types.ts` + `src/screen-tools/` 分发（dispatch/server/index）
- 改动：① EXPOSED_TOOL_NAMES + screen_input_method（13→14）；② 新增导出 OBSERVE_TOOL_NAMES = [perceive, perceive_region, window_title, windows_list, screen_size, input_method]（感知类白名单——cu_observe 用）；③ 分发路由 screen_input_method → bridge.call
- 验证：screen-tools 单测（白名单含新工具 + 分发路由）；module-boundaries 无 screen-mcp import 违规
- 回滚：git revert

### Step 3: brain-link——cu_observe + cu_input_method（工具面 5→7）
- 文件：`src/openhands-tools/brain-link.ts`
- 改动：① cu_observe：tool ∈ OBSERVE_TOOL_NAMES（白名单）→ 复用 callScreenToolHttp 调 screen-tools；操作类 → 拒绝（ERR_OPENHANDS_TOOLS_OBSERVE）；② cu_input_method：调 screen-tools screen_input_method（复用 http 链路，不 import screen-mcp）；③ buildToolsList 加 2 工具（cu_observe 动态描述可复用 plan 55 schema 缓存）
- 验证：brain-link.test.ts mock screenTools → cu_observe 感知类同步返回断言 + 操作类拒绝断言 + cu_input_method 返回断言
- 回滚：git revert

### Step 4: 测试补全 + README 同步 + 验证
- 文件：`src/openhands-tools/brain-link.test.ts` + `src/openhands-tools/README.md` + `agent.md`
- 改动：① cu_observe 感知类/操作类拒绝/cu_input_method 3 组用例；② README 工具表 5→7（cu_observe/cu_input_method 说明）；③ agent.md 接口规范同步
- 验证：`npm run check -- --strict` + `npm test` + `npm run verify` 全绿
- 回滚：git revert
