# Plan: 大脑工具面极简重构（兼容 dsh 极简模式——4 工具一次性替换）

> 创建日期: 2026-08-15 15:50
> 场景: 大脑（deepseek-v4-flash）执行 e2e 任务每步 LLM 推理 30-100s + 嵌套 JSON 增加模型解析负担。复用 dsh 极简模式（bash + str_replace_editor 双工具）重构大脑工具面——输入输出形状向模型训练面收敛（用户拍板大计划 + design 已确认 4 工具命名/cu_schema 移除）。
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/modules/brain-tool-minimal.md`（7 决策已确认）
> 关联 design: `project_develop_docs/designs/brain-tool-minimal.md`（终态 + 4 工具描述全文）
> Blocked by: 无——可立即开工（spec/design 已确认）

## 变更范围

- 修改：`src/openhands-tools/types.ts`（CuCommandArgs/ACT_COMMAND_MAP/OBSERVE_COMMAND_MAP/TaskPhase/CuStatusResult 新增；CuActArgs 旧 {tool,args} 移除）
- 修改：`src/openhands-tools/brain-link.ts`（工具面 7→3：cu_act/cu_observe/cu_status；command 分发器；纯文本返回；phase 惰性验证；去 step）
- 修改：`src/openhands-tools/brain-save-mcp.ts`（4 工具 → cu_memory 单工具 4 command：recall/save_workflow/save_pitfall/save_audit；扁平输入 + 纯文本返回）
- 修改：`src/openhands-tools/computer-use-user-interact.ts`（注入模板旧工具引用 → 新工具名/新形状）
- 修改：`src/openhands-tools/e2e-mcp.ts`（e2e_spawn 写 brain-session.json 加 phase/ready 初始态）
- 修改：`src/openhands-tools/brain-link.test.ts` + `brain-save-mcp.test.ts` + `e2e-mcp.test.ts` + `brain-inject.test.ts`（新返回结构断言）
- 修改：`src/openhands-tools/agent.md`（接口规范节——工具面 7→3 + cu_memory 归属 + 去 step）
- 文档（主 agent）：spec 状态更新（待决点确认→已拍板）、openhands-tools README 工具表、AGENTS.md 结构树
- 不改动：screen-tools/screen-mcp 引擎（**零改动**——command 映射层在 brain-link 内部重组）、e2e-mcp 观测工具面（e2e_* 不变）、brain-inject.ts 共享注入底层（injectBrainMessage 不变）

## 验收标准（必填，可验证）

- [x] brain-link tools/list 返回 **3 工具**（cu_act/cu_observe/cu_status），旧 4 工具（cu_get_events/cu_trace/cu_input_method/cu_schema）消失
- [x] cu_act {command:"click", x:100, y:200} → screen-tools screen_click 执行成功，返回**纯文本**（无 step、无嵌套 JSON）
- [x] cu_status {command:"status"} 返回 {phase, ready, last_action, stalled}（**无 step**）
- [x] 三分屏就位时 cu_status 触发 phase 环境准备→执行（win API 惰性验证，非大脑自报——screen_screen_size 实际屏宽 × 归一化动态几何）
- [x] brain-save-mcp cu_memory {command:"save_pitfall", goalKey, content} 写入 goal_memory 成功，纯文本返回
- [x] 注入模板（computer-use-user-interact.ts）全文无旧工具引用残留（cu_get_events/cu_schema/cu_input_method/cu_save_* 零出现——grep 计数 0）
- [x] npm test 全绿 + npm run check --strict 全绿 + npm run verify 全绿

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（brain-tool-minimal.md 状态：讨论中 → 已确认，待决点三项落定）
- [x] 对抗式审查已执行（openhandstools-reviewer——审查报告落盘 `audits/review-2026-08-15-plan66-brain-tool-minimal.md`，结论"有条件通过"3 项 🟡 全修复）
- [x] postmortem 已落盘 audits/（先审查后复盘，勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-tools README 大脑工具面表）
- [x] AGENTS.md 结构树 + 移植节奏同步（openhands-tools 条目）

## 前置条件

- [x] spec 已确认（7 决策 + 待决点三项）
- [x] design 已确认（4 工具命名 + cu_schema 移除 + 自包含描述全文）

## 分步执行

### Step 1: types.ts 类型先行

- 文件：`src/openhands-tools/types.ts`
- 改动：新增 `CuCommandArgs {command, [k]: unknown}`、`ACT_COMMAND_MAP`（8 动作 command → screen_* tool）、`OBSERVE_COMMAND_MAP`（7 观察 command → screen_* tool）、`TaskPhase`、`CuStatusResult`（phase/ready/last_action/stalled）；移除 `CuActArgs`（旧 {tool,args} 嵌套）；`BrainInjectionMessage.step` 移除（去 step，改 toolName 语义）
- 验证：typecheck 通过；brain-link/brain-save 引用处编译报错 = 预期（待 Step 2/3 消）
- 回滚方式：git revert 本步 commit

### Step 2: brain-link.ts 工具面重构（3 工具 + command 分发器 + 纯文本 + phase）

- 文件：`src/openhands-tools/brain-link.ts`
- 改动：
  - STATIC_TOOLS → 3 工具定义（cu_status 增 phase 语义；cu_get_events/cu_trace 并入 cu_status 的 trace command）
  - CU_ACT_BASE/CU_OBSERVE_BASE/CU_INPUT_METHOD_TOOL/CU_SCHEMA_TOOL → 重写（cu_input_method 并入 cu_observe 的 input_method command；cu_schema 移除）
  - buildCuActTool/buildCuObserveTool/buildCuSchemaResult/buildToolsList → 自包含描述（design「工具描述全文」节逐字用）
  - call()/callCerebellum() 分发 → command 分发器（cu_act/cu_observe 走 ACT_COMMAND_MAP/OBSERVE_COMMAND_MAP）
  - dispatchSingleAction/dispatchObserve/dispatchInputMethod → 映射层调用 + 纯文本返回组装（body + 行尾 `[error: ...]`）
  - cu_status.status → phase 惰性验证（phase=环境准备 → screen_windows_list 检查三分屏 640/640/1280 → 就位写 phase=执行/ready=true，brain-session.json 读写）
  - ctx.hook.step 移除（hook 注入消息去"第 N 步"，stalled 检测保持 noProgress）
- 验证：npm test（brain-link.test.ts 新断言）+ tools/list 手测（npx tsx 起 stdio 或单测断言 3 工具）
- 回滚方式：git revert 本步 commit

### Step 3: brain-save-mcp.ts → cu_memory

- 文件：`src/openhands-tools/brain-save-mcp.ts`
- 改动：4 工具（cu_save_workflow/pitfall/audit + cu_recall）→ **cu_memory 单工具 4 command**；输入扁平 {command, goalKey, content}；返回纯文本（写成功 → `save_pitfall ok`；recall → 命中条目纯文本）
- 验证：npm test（brain-save-mcp.test.ts 新断言）
- 回滚方式：git revert 本步 commit

### Step 4: e2e-mcp.ts brain-session.json phase 初始态

- 文件：`src/openhands-tools/e2e-mcp.ts`
- 改动：writeBrainSessionFile 写 `{sessionId, at, phase: "环境准备", ready: false}`；cleanup 不变
- 验证：npm test（e2e-mcp.test.ts 断言 brain-session.json 含 phase 字段）
- 回滚方式：git revert 本步 commit

### Step 5: 注入模板更新（computer-use-user-interact.ts）

- 文件：`src/openhands-tools/computer-use-user-interact.ts`
- 改动：COMPUTER_USE_USER_INTERACT_TEMPLATE + buildThreeScreenWorkflow 全文——cu_act {tool,args} → cu_act {command, ...扁平}；cu_trace/cu_get_events/cu_status/cu_save_* → 新名新形状；搭屏步骤模板同步 command 化；**并入应用域坑预防（逆向工程，design「坑 → 描述预防分流」B 类）**：VS Code 标签切换优先 ctrl,pageup/pagedown（Quick Open ctrl,p 焦点敏感勿依赖）、菜单打开用助记键（alt,f / alt,v / alt,o）、打开文件对话框流程（Ctrl+O → 定位输入框 → Ctrl+A 清空 → type 路径 enter:false → 感知验证 → Esc 关输入法工具栏 → 点「打开(O)」，相对路径失败换完整路径）、VS Code 句柄失效重新枚举窗口（screen_windows_list）
- 验证：grep 全文无旧工具引用；npm test（e2e-mcp.test.ts 闭环指令断言）
- 回滚方式：git revert 本步 commit

### Step 6: 测试更新 + 全量验证

- 文件：`src/openhands-tools/brain-link.test.ts` / `brain-save-mcp.test.ts` / `e2e-mcp.test.ts` / `brain-inject.test.ts`
- 改动：断言更新（纯文本返回/新工具面/phase 字段/无 step）
- 验证：`npm test` + `npm run check -- --strict` + `npm run verify` 全绿
- 回滚方式：git revert 本步 commit

### Step 7: 文档同步（主 agent 专属）

- 文件：`project_develop_docs/specs/modules/brain-tool-minimal.md` / `src/openhands-tools/README.md` / `AGENTS.md` / `src/openhands-tools/agent.md`
- 改动：spec 状态改已确认 + 待决点落定；README 大脑工具面表（7→3 + cu_memory）；AGENTS.md 结构树 openhands-tools 条目；agent.md 接口规范节
- 验证：`npm run check -- --strict` 全绿 + doc-reference-freshness
- 回滚方式：git revert 本步 commit
