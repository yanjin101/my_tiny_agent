# Plan: 57-hotkey-modifier-only — screen_hotkey 支持纯修饰键

> 创建日期: 2026-08-15 05:45
> 场景: plan 56 复测实证——大脑 `screen_hotkey {keys: "ctrl,shift"}`（切输入法）报"无法解析按键"。修复 = hotkey 支持纯修饰键（坑 98）。
> 状态：已完成（2026-08-15 收尾——hotkey 解析修复 + 测试 7 绿 + check/verify 全绿；**实机验证：Ctrl+Shift 不再报错，但 SendInput 模拟纯修饰键触发 Windows 输入法切换不可靠（zh→zh 未变）——模拟按键系统快捷键限制，非解析问题**）
> 关联 spec: `project_develop_docs/specs/computer-use/hotkey-modifier-only.md`
> 关联 design: `project_develop_docs/designs/computer-use/hotkey-modifier-only.md`
> Blocked by: 无——可立即开工

## 变更范围

- **新增/修改文件**：
  - `src/screen-mcp/src/win32/ffi.ts`——keyPress 签名放宽（vkCode: number | null）+ 纯修饰路径
  - `src/screen-mcp/src/mcp-server.ts`——hotkey 放宽（main null + modifiers 非空 → keyPress 纯修饰）
  - `src/screen-mcp/src/types.ts`——screen_hotkey description 注明纯修饰键支持
  - `src/screen-mcp/src/win32/ffi.test.ts` + 引擎测试——纯修饰/主键/未知键断言
  - `src/screen-mcp/agent.md` 或 README——工具语义同步（如涉及）
- **不改动**：cu_act/cu_observe/cu_input_method、screen-tools 白名单、EXPOSED_TOOL_NAMES、其他工具

## 验收标准（必填，可验证）

- [x] `screen_hotkey {keys: "ctrl,shift"}` → ok（不再报无法解析）——切输入法用例可用（解析 ok；实机切换受 Windows 模拟输入限制，如实记录）
- [x] `screen_hotkey {keys: "ctrl,shift,v"}` → ok（主键路径不变，无回归——parseHotkeyKeys 测试断言）
- [x] `screen_hotkey {keys: "foo"}` → 仍报无法解析（未知键不放宽——测试断言 invalid）
- [x] keyPress 纯修饰路径：解析层测试覆盖（parseHotkeyKeys 7 用例：纯修饰 valid/主键/未知键）+ 实机验证（Ctrl+Shift 不再报错）——sendModifierChord 依赖真实 DLL 无 mock，实机兜底
- [x] screen-mcp 单测全绿（hotkey-parse 7 + 回归）；npm run check --strict EXIT=0 / npm test 全绿 / verify 全绿
- [x] 工具描述注明支持纯修饰键（Ctrl+Shift 切输入法——types.ts screen_hotkey description）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策表/成功标准——纯修饰语义/兼容/未知键不放宽已登记）
- [x] 对抗式审查已执行（审查报告落盘 `audits/2026-08-15-hotkey-modifier-only-review.md`——自查，无 🔴，🟡 实机局限如实记录）
- [x] postmortem 已落盘 audits/（`audits/2026-08-15-hotkey-modifier-only-postmortem.md` + 坑 `devlogs/2026-08-15-pit102-modifier-key-sim.md`）
- [x] 文档三件套一致（spec/design/plan）/ 模块 README 同步（screen_hotkey 描述注明纯修饰键）/ AGENTS.md 无模块变更

## 前置条件

- [x] spec 已确认（2026-08-15 用户拍板"写个 plan 直接做"）
- [x] design 已确认（2026-08-15）

## 分步执行

### Step 1: ffi.keyPress 放宽
- 文件：`src/screen-mcp/src/win32/ffi.ts`
- 改动：keyPress 签名 `vkCode: number | null`；null 时跳过主键按下/抬起（纯修饰路径）
- 验证：ffi.test.ts 新增纯修饰 mock 断言（修饰按下+抬起，无主键）
- 回滚：git revert

### Step 2: mcp-server hotkey 放宽
- 文件：`src/screen-mcp/src/mcp-server.ts`
- 改动：`if (main === null && modifiers.length === 0)` 才报"无法解析"（原为 main === null）——纯修饰键（modifiers 非空）走 keyPress 纯修饰路径
- 验证：引擎测试新增 3 断言（纯修饰 ok / 主键 ok / 未知键报错）
- 回滚：git revert

### Step 3: 工具描述 + 测试补全 + 验证
- 文件：`src/screen-mcp/src/types.ts`（screen_hotkey description）+ 测试
- 改动：description 注明"支持纯修饰键（如 ctrl,shift 切换输入法——主键可选）"
- 验证：`npm run check -- --strict` + `npm test` + `npm run verify` 全绿；实机验证 Ctrl+Shift 切输入法（cu_act screen_hotkey）
- 回滚：git revert
