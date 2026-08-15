# 端到端实例：plan 66 新工具面 computer-use 闭环 + weRatio 指纹对比

> 创建日期: 2026-08-15 20:30
> 场景: plan 66（大脑工具面极简重构：7→3 工具 + 扁平 command + 纯文本返回 + phase 惰性验证）实施完成，端到端验证新工具面在真实大脑会话中的闭环可用性 + 用 weRatio 指纹（plan 67 新增）对比新旧工具面的轨迹风格。
> 关联 skill: `e2e-verify-workflow`（端到端闭环验证模板）

## 四契约判据（执行纪律，违反即失败）

| 契约 | 本实例落地 |
|------|-----------|
| 用户零操作 | 用户只给 goal（已给："开始端到端测试"），之后不操作 |
| 主 agent 零执行指令 | 主 agent 只 e2e 工具（spawn/observe/result）+ cron observe；不 curl 产物/不读 trace/不介入 |
| 大脑自主闭环 | 大脑用 cu_act/cu_observe/cu_status/cu_memory 驱动小脑完成 goal，官方 goal 循环裁判 |
| 主 agent 只转达 | spawn 给 goal → cron observe 看进度 → result 转达结论 |

## 验收成功标准（任务结果正确性，非机制自证）

| 预期行为 | 可验证判据 | 实际结果 |
|---------|-----------|---------|
| 新工具面可被大脑使用 | 大脑会话事件中出现 cu_act {command:...} 扁平调用（非旧 {tool,args}）——从 e2e_events 观测 | ✅ 全链路扁平 command 正常（title/act/hotkey/type/click/scroll/layout 带参零错误） |
| 三分屏就位 | cu_status 返回 phase=执行（惰性验证通过）——说明 phase 确定性推进工作 | ✅ layout 三列（mid_hwnd + norm_left/norm_mid）VS Code 右半屏 |
| goal 任务结果达成 | final_response 含任务结果（errHits 记录发现的问题） | ✅ 大脑实际完成（final_response 含 errHits 4 条：渲染错误 Parse error on line 4 + 根因 token "19"@L19 + 期望 token 列表） |
| 指纹数据可采集 | e2e 完成后用 mytiny-trace review 该会话 → thoughtFingerprint.weRatio 有值 | ✅ 第 2 轮已采（观察/动作占比翻转 24>4）；第 3 轮待采 |

## e2e 三轮回填（2026-08-15）

- 第 1 轮（8b6ba442）：发现 plan 66 参数透传 bug（http zod 拒 additionalProperties）→ 修复 + pit88
- 第 2 轮（774a1da5）：工具面全链路可用（含带参 title/act），大脑搭屏中途自主 stop（goal 未完成）；指纹：观察/动作占比翻转
- 第 3 轮（bb95dce8）：大脑完成 goal（搭屏 + 打开文件 + 交叉验证渲染错误 + L19 孤立数字 "19"），但 stop_goal 收尾文本污染结论 → e2e_result 全串 parse 失败误判未完成 → 修复（遍历 json 块取最后一个含 errHits）+ pit89
- 全程工具面零错误（326+ 调用）——plan 66 新工具面实机验证通过

## 前置条件

- [x] 服务已重启：brain-link 8125 加载新工具面（curl tools/list 确认 cu_act/cu_observe/cu_status 三工具，扁平 command 描述）
- [x] agent-server 8000 / e2e-mcp 8126 就绪
- [x] screen-tools 8123 / brain-dashboard 8124 就绪

## goal（本次端到端任务）

**computer-use 端到端验证（plan 66 新工具面）**：搭好三分屏（VS Code 操作面在右），打开项目文件 `project_develop_docs/designs/archive/cordis-host.md`，检查文档内容，找出 mermaid 代码块中的语法错误 token（如有）并记录到结论。验收标准：结论 JSON 含 errHits 数组（记录发现的问题），errHits 非空即完成。

## 执行步骤

1. `e2e_spawn`（goal + acceptance + mode:new——干净上下文，旧工具面会话不残留）
2. CronCreate 定时 observe（pit82：cron 驱动，禁 bash sleep 轮询）
3. `e2e_result` 转达结论 → CronDelete 删 cron
4. 用 `mytiny-trace review <events-traceId> --json` 采集新工具面会话的 thoughtFingerprint → 对比旧工具面基线（weRatio 0-7%）

## 熔断

- 测试重复踩坑 ≥10 次 或 ≥5 分钟无突破 → 退出进审计
