# Plan: 58-vision-memory — 大脑视觉记忆（空间认知：光标/z-order/重叠）

> 创建日期: 2026-08-15 06:25
> 场景: 大脑无空间认知（鼠标在哪/谁在前/谁重叠）——切输入法鼠标挡图标误判"还是 zh"（坑 99/102）。补确定性 Win32 空间原语（GetCursorPos/EnumWindows z-order/rect 相交）。
> 状态：进行中（2026-08-15 认领）
> 关联 spec: `project_develop_docs/specs/computer-use/vision-memory.md`
> 关联 design: `project_develop_docs/designs/computer-use/vision-memory.md`
> Blocked by: 无——可立即开工（57 已完成）

## 变更范围

- **新增/修改文件**：
  - `src/screen-mcp/src/win32/ffi.ts`——getCursorPos + enumWindowsZOrder（z_index）+ rectsOverlap/coveringWindows
  - `src/screen-mcp/src/mcp-server.ts` + `types.ts`——screen_cursor_pos / screen_z_order / screen_occlusion
  - `src/screen-mcp/src/win32/ffi.test.ts`——rectsOverlap/coveringWindows 纯函数测试
  - `src/screen-tools/types.ts`——EXPOSED 14→17 + OBSERVE_TOOL_NAMES +3
  - `src/screen-tools/` 分发——3 工具路由
  - `src/openhands-tools/brain-link.test.ts`——cu_observe 新工具断言（如需）
  - 文档：screen-tools/brain-link README + agent.md（14→17）
- **不改动**：操作类（click/type/hotkey 等）、cu_act、其他感知工具逻辑、e2e-mcp/brain-save

## 验收标准（必填，可验证）

- [ ] screen_cursor_pos 返回光标坐标（GetCursorPos，毫秒级）
- [ ] screen_z_order 返回窗口按层级排序（0=最顶，含 rect）
- [ ] screen_occlusion 返回覆盖指定坐标/区域的窗口（按 z-order）
- [ ] ffi 纯函数测试（rectsOverlap/coveringWindows mock 断言）；screen-mcp 单测全绿
- [ ] cu_observe 白名单 +3（cursor_pos/z_order/occlusion 感知类）——大脑可直接查
- [ ] npm run check --strict / npm test / npm run verify 全绿
- [ ] 无新依赖、无 screen-mcp import 违规（module-boundaries）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [ ] 决策变更已同步 spec（决策表/成功标准）
- [ ] 对抗式审查已执行（审查报告落盘 audits/，结论回填 plan）
- [ ] postmortem 已落盘 audits/（复盘与审查报告成对）
- [ ] 文档三件套一致 / 模块 README 同步 / AGENTS.md 结构树+移植节奏同步

## 前置条件

- [x] spec 已确认（2026-08-15 用户拍板：最小空间认知工具，不依赖视觉大模型）
- [x] design 已确认（2026-08-15）

## 分步执行

### Step 1: ffi 空间原语
- 文件：`src/screen-mcp/src/win32/ffi.ts`
- 改动：① getCursorPos（GetCursorPos(&POINT)）② enumWindowsZOrder（改造 enumWindows 加 z_index——回调按 z-order 顺序记 index）③ rectsOverlap/coveringWindows（rect 相交纯函数）
- 验证：ffi.test.ts 新增 rectsOverlap/coveringWindows mock 断言（不依赖真实窗口）
- 回滚：git revert

### Step 2: screen 工具注册
- 文件：`src/screen-mcp/src/mcp-server.ts` + `types.ts`
- 改动：SCREEN_TOOLS + screen_cursor_pos/screen_z_order/screen_occlusion（无参/坐标参数，description 注明确定性毫秒级）
- 验证：screen-mcp 测试（工具面 +3）；smoke 实机调用
- 回滚：git revert

### Step 3: screen-tools 白名单 + OBSERVE
- 文件：`src/screen-tools/types.ts` + 分发
- 改动：EXPOSED_TOOL_NAMES 14→17 + OBSERVE_TOOL_NAMES +3（cursor_pos/z_order/occlusion）+ 分发路由
- 验证：screen-tools 测试（白名单 17 + OBSERVE 9）
- 回滚：git revert

### Step 4: 验证 + 文档 + 提交
- 文件：brain-link.test.ts（cu_observe 新工具断言）+ README/agent.md
- 改动：cu_observe 白名单自动覆盖（OBSERVE_TOOL_NAMES 扩展）；文档 14→17 同步
- 验证：`npm run check -- --strict` + `npm test` + `npm run verify` 全绿；实机 cu_observe 调 3 新工具
- 回滚：git revert
