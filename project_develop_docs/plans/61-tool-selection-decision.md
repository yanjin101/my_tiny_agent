# Plan: 61-tool-selection-decision — 感知工具选型决策（win API / YOLO / OCR 何时用哪个）

> 创建日期: 2026-08-15 08:15
> 场景: 感知工具选型决策——大脑对 win API / YOLO / OCR 三通道何时用哪个不会选（坑 104/105 根因：YOLO/OCR 判布局不可靠、layout 漏三列），本次给显式选型引导（goal 模板 + 工具 description）
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/computer-use/tool-selection-decision.md`
> 关联 design: `project_develop_docs/designs/computer-use/tool-selection-decision.md`
> Blocked by: 无——可立即开工（plan 55 渐进式已落地，本次在其上加选型决策）

## 变更范围
- 新增：`project_develop_docs/specs/computer-use/tool-selection-decision.md`（选型决策 spec）+ `project_develop_docs/designs/computer-use/tool-selection-decision.md`（design）
- 修改：`src/openhands-tools/computer-use-user-interact.ts`（goal 注入模板加「感知通道选型」节 + 组合模式案例）
- 修改：`src/screen-mcp/src/types.ts`（screen_* 工具 description 补"何时用"选型提示——重点：screen_windows_list/window_title/icons/perceive/act/layout）
- 修改：`src/openhands-tools/brain-link.ts`（cu_observe/cu_schema 描述补充选型引导——可选，如模板已覆盖则跳过）
- 修改：**`.mypi/goal_memory/env.md`（大脑 profile 常驻认知——主 agent 改，追加「感知通道选型」节）**
- 测试：brain-link.test.ts 断言模板含选型节；screen-mcp 相关测试断言 description 含选型提示
- 不改动：工具面枚举（EXPOSED_TOOL_NAMES 15 不变）、cu_* 工具集（7 个不变）、e2e-mcp、brain-save

## 验收标准（必填，可验证）
- [x] 1. computer-use goal 注入模板含「感知通道选型」节：3 通道（win API/YOLO/OCR）适用场景表 + 「不盲点」组合模式（YOLO 定位图标 → hover → OCR 读 tooltip 确认 → 点击）
- [x] 2. screen_* 工具 description 含"何时用"选型提示（已覆盖：windows_list/window_title/icons/perceive/perceive_region/act/layout 7 工具）
- [x] 3. 大脑搭三分屏回归：用 screen_layout_windows 三列（mid_hwnd）+ screen_windows_list 坐标确认布局（不再 YOLO/OCR 猜）——**坑 104/105 回归通过**（e2e-mstlkvkt 实证：布局用 windows_list 权威坐标 + 三列 cu_schema 确认；VS Code 未启动系环境限制，非选型问题）
- [x] 4. npm run verify 全绿（typecheck + 全量测试 + check 25 项 --strict；transport-openhands flaky 重跑确认）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）
- [x] 决策变更已同步 spec（决策表/成功标准——选型决策表 + 组合模式 + 大脑 profile 落点）
- [x] 对抗式审查已执行（`project_develop_docs/audits/plan-61-tool-selection-decision-review.md`，结论回填：17→15 + 占位符修复）
- [x] postmortem 已落盘 audits/（`project_develop_docs/audits/postmortem-2026-08-15-plan61-tool-selection-decision.md`）
- [x] 文档三件套一致 / 模块 README 同步 / AGENTS.md 结构树+移植节奏同步（AGENTS.md 大脑环境指示节已加感知通道选型）

## 前置条件
- [x] spec 已确认（用户拍板：选型决策表草案 + 组合模式案例）
- [ ] design 已确认

## 分步执行

### Step 1: spec（工具选型决策）
- 文件：`project_develop_docs/specs/computer-use/tool-selection-decision.md`
- 改动：决策表（3 通道适用场景）+ 组合模式（不盲点：YOLO→hover→OCR→点击）+ 工具描述选型提示要求 + 落点（模板 + types.ts description）
- 验证：`npm run check -- --strict` 绿（doc-completeness/workflow 时序）

### Step 2: design
- 文件：`project_develop_docs/designs/computer-use/tool-selection-decision.md`
- 改动：选型决策表设计（通道职责边界）+ 模板节文本设计 + description 选型提示设计（每个工具一句话"何时用"）
- 验证：mermaid 图（决策流程）+ check --strict 绿

### Step 3: implement（委托 coder）
- 文件：`src/openhands-tools/computer-use-user-interact.ts` + `src/screen-mcp/src/types.ts`（+ brain-link.ts 可选）
- 改动：模板加选型节 + 组合模式案例；description 补选型提示
- 验证：typecheck + 新增测试断言
- 回滚：git revert 对应 commit

### Step 4: test
- 文件：brain-link.test.ts / screen-mcp 相关测试
- 改动：断言模板含选型节 + description 含选型提示
- 验证：npm test 全绿

### Step 5: verify
- 验证：npm run verify --strict 全绿 + 端到端回归（搭三分屏三列 + win API 确认布局）
