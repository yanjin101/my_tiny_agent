# Plan: 62-double-click-win-key — 双击原语 + Win 键注入修复（VS Code 启动能力）

> 创建日期: 2026-08-15 08:50
> 场景: VS Code 启动能力缺口——大脑 8+ 方式启动 VS Code 全受阻（keybd_event Win 键系统层面无效 + 无双击工具）。补工具能力：screen_click 双击原语 + 修饰键 SendInput 扫描码路径。
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/computer-use/double-click-win-key.md`
> 关联 design: `project_develop_docs/designs/computer-use/double-click-win-key.md`
> Blocked by: 无——可立即开工（plan 61 已完成提交）

## 变更范围
- 修改：`src/screen-mcp/src/win32/ffi.ts`（mouseDoubleClick 函数 + keyPress 修饰键走 SendInput 扫描码 + **修复 INPUT 缓冲布局——x64 sizeof=40/union@8（审查 🔴#1）**）
- 修改：`src/screen-mcp/src/mcp-server.ts`（click handler 支持 double 参数 + hotkey 修饰键路径）
- 修改：`src/screen-mcp/src/types.ts`（screen_click schema 加 double 可选参数 + description）
- 修改：`src/screen-mcp/src/dispatch.ts`（screen_click case 透传 double——审查 🔴#2）
- 修改：`src/screen-mcp/src/screen-bridge.ts`（adaptArgs 保留 double——审查 🔴#2）
- 修改：`src/screen-tools/types.ts`（SCREEN_TOOL_REQUIRED_ARGS 镜像 screen_click 可选 double）
- 测试：screen-mcp 相关测试（double click 断言 + win 键路径断言 + **真实 ABI 校验——sizeof/offset 断言，审查 🟡#3**）
- 不改动：工具面枚举（EXPOSED_TOOL_NAMES 15 不变）、cu_* 工具集、brain-link、e2e-mcp

## 验收标准（必填，可验证）
- [x] 1. screen_click 支持 `double: true` → 双击左键（鼠标事件：move + 两次 down/up + 间隔）——并打通消费层透传（dispatch.ts + screen-bridge.ts，审查 🔴#2 修复）
- [x] 2. 修饰键（含 win）keyPress 改 SendInput 扫描码路径（Win / Win+R 系统快捷键识别）——**INPUT 缓冲按真实 ABI 修复（x64 cbSize=40/wVk@8/wScan@10，审查 🔴#1）**；不破坏 Ctrl+Shift 切输入法（plan 57 回归）
- [x] 3. screen-tools 白名单 schema 镜像同步（screen_click 可选 double 透传）
- [x] 4. npm run verify 全绿（typecheck + 全量测试 + check 25 项 --strict；transport-openhands flaky 重跑确认）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）
- [x] 决策变更已同步 spec（变更范围含 dispatch/screen-bridge + INPUT 缓冲修复项）
- [x] 对抗式审查已执行（`project_develop_docs/audits/plan-62-double-click-win-key-review.md`，结论回填：🔴#1 INPUT 布局 + 🔴#2 double 透传均已修）
- [x] postmortem 已落盘 audits/（`project_develop_docs/audits/postmortem-2026-08-15-plan62-double-click-win-key.md`）
- [x] 文档三件套一致 / 模块 README 同步 / AGENTS.md 结构树+移植节奏同步

## 前置条件
- [x] spec 已确认（用户拍板：双击 + Win 键修复）
- [ ] design 已确认

## 分步执行

### Step 1: spec（双击 + Win 键修复）
- 文件：`project_develop_docs/specs/computer-use/double-click-win-key.md`
- 改动：双击原语设计（参数/事件序列）+ Win 键修复设计（SendInput 扫描码路径）
- 验证：check --strict 绿

### Step 2: design
- 文件：`project_develop_docs/designs/computer-use/double-click-win-key.md`
- 改动：mermaid 流程 + 双击事件时序 + Win 键路径设计
- 验证：check --strict 绿

### Step 3: implement（委托 coder）
- 文件：ffi.ts / mcp-server.ts / types.ts（screen-mcp）+ screen-tools types.ts
- 改动：mouseDoubleClick + keyPress 修饰键扫描码 + double 参数
- 验证：typecheck + 新增测试
- 回滚：git revert

### Step 4: test
- 验证：npm test 全绿

### Step 5: verify + 端到端回归
- 验证：npm run verify --strict + 大脑启动 VS Code（双击/Win+R）→ 三分屏完整闭环
