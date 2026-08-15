# Instance Workflow: input-method-ime-e2e — 打字输入法纪律端到端验证（plan 64 修复效果）

> 创建日期: 2026-08-15 11:50
> 场景: 端到端闭环验证——用户给 goal（VS Code Quick Open 输入路径打开 cordis-host.md），大脑自主闭环（cu_input_method 查输入法 → shift 切英文 → 复查 → screen_type 打字 → 感知确认 → 回车）。验证 plan 64 修复：cu_input_method 准确反映中英模式 + screen_hotkey shift 有效切换（keybd_event），打字路径无乱码。
> 模板: `e2e-verify-workflow`（端到端专项子模板——integration-test-workflow 的端到端场景）
> 关联 plan: `project_develop_docs/plans/64-input-method-ime-mode.md`

## 前置条件

- [x] 服务就绪（screen-tools 8123 / brain-link 8125 / e2e-mcp 8126 / agent-server 8000 活）
- [x] VS Code 右半区在位（三分屏已搭，无需重搭）
- [x] plan 64 已实施（cu_input_method Paddle OCR label 检测 + keyPress 纯 shift keybd_event，实机 zh→en→zh 已验证）

## 执行纪律（四契约——违反即失败）

| 契约 | 含义 | 违反形态（禁止） |
|------|------|-----------------|
| 用户零操作 | 用户只给 goal，之后不操作 | 让用户开页面/人工确认 |
| 主 agent 零执行指令 | 不亲手执行任何操作 | 不 curl 打 API、不读 trace/事件流验证、不 CDP 断言、不干预执行 |
| 大脑自主闭环 | 大脑用 cu_* 驱动小脑自主完成 | 主 agent 替大脑执行/裁判 |
| 主 agent 只转达 | 只用 e2e MCP 四工具：spawn → observe → intervene（仅用户叫停）→ result | 亲手验证产物、判停滞、介入 |

## 验收成功标准（判据表——任务结果正确性，非机制自证）

| 预期行为 | 可验证判据（e2e_result 确定性返回） |
|---------|-----------------------------------|
| goal 任务结果达成 | final_response 含任务结论（文件打开成功 + 打字无乱码说明） |
| 输入法检测反映中英切换 | final_response/errHits 记录 cu_input_method 状态变化：zh → shift → **en**（修复前恒 zh，本次须出现 en） |
| 路径输入成功（打字无乱码） | final_response/errHits 说明：上屏感知无顿号/撇号乱码 + 文件打开成功（标题栏 cordis-host.md） |
| 复盘三写点落盘 | errHits 含复盘记录确认（cu_save_audit 落盘） |

> 判据红 = 任务结果不正确 → 退出走 bug-fix-workflow（修复 → 回归 → 重进），不事后验尸。

## 执行方式（Step 3）

1. `e2e_spawn`（mode:new，goal + acceptance 注入打字输入法纪律）
2. **后台 observe 轮询**（`run_in_background: true`，禁止前台 sleep 阻塞）等完成通知
3. `e2e_result` 转达结论，对照判据表

## 熔断红线

重复踩坑 ≥10 次 或 耗时 ≥5 分钟未突破 → 退出进审计（落盘坑 + 复盘 + 闭坑分流）。
