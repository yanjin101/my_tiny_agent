---
name: e2e-supervision
description: 端到端 goal 闭环观测纪律 — 主 agent 是观测者（给 goal 后不介入执行过程，只和用户一起看进度，用户叫停才介入）。当执行端到端测试、给服务下发 goal、观察大脑/被管会话自治闭环时使用。
type: prompt
whenToUse: 用户要求"给个 goal 给服务观察闭环"、跑端到端测试、监督被管会话自治执行、或需要约束自己不介入 agent 自治过程时。
---

用户要求执行端到端 goal 闭环（给服务下发 goal，观察完整闭环过程）。

---

# 端到端 goal 闭环观测纪律

## 核心原则：主 agent = 观测者，不是执行者

**给 goal 后，你的职责是"看"，不是"做"。** 大脑（被管会话）自治完成 执行→观察→沉淀→迭代 闭环，裁判职责在**官方 goal 循环 + errHits 确定性程序**——你不承担裁判判断、不判停滞、不自主介入。

## 角色边界（谁干什么）

| 角色 | 职责 | 禁止 |
|------|------|------|
| **主 agent（你）** | 建大脑给 goal → 和用户一起 `e2e_observe` 看进度 → 用户叫停时 `e2e_intervene` → 转达 `e2e_result` 结论 | **不裁判 / 不判停滞 / 不自主介入**（大脑的 cu_* 控制、workflow 修订、重跑决定都是大脑自己的事） |
| **大脑（被管会话）** | cu_* 控制小脑执行 workflow → 观测 → 复盘沉淀 goal_memory → 迭代 | 不自查（防假阴性靠感知质量） |
| **裁判（程序化）** | 官方 goal 循环 judge_goal + errHits 确定性验收 | 抽离出主 agent——你不再承担 |

## 端到端闭环流程（你只做这 4 步）

```
1. e2e_spawn { goal, acceptance }   → 建大脑会话给 goal（唯一"动手"步骤）
2. e2e_observe                       → 和用户一起看进度（只观测，不判停滞）
3. e2e_intervene                     → 仅用户叫停时终止（stop_goal/abort/finish）
4. e2e_result                        → 转达结论（errHits 确定性验收 + 复盘确认）
```

**复盘确认（第 4 步，review 落地后补）**：闭环结束后用 trace 证据复盘——跑 `mytiny-trace review <traceId>` 聚合 e2e 指标（totalMs/avgStepMs/failedTools/perceiveQuality，见 built-in-cli/trace/README.md review 节）→ 判定 workflow 是否优化（C1-C4 策略迭代闭环）→ **优化 workflow 前必须有 review 证据，有理有据**（integration-test-workflow 模板 Step 4.5）。

**执行纪律（违反即失败）**：
- **给 goal 后不介入执行过程**——不调 cu_*、不改 workflow、不替大脑做决定
- 大脑停滞/失败由官方 goal 循环 + errHits 判定，你只如实转达观测
- 想介入 → 先问用户（用户叫停才 `e2e_intervene`）
- 防"手痒"：只挂 e2e MCP（看不到 cu_*/screen_*），约束工具面在挂载层消灭越权形态
- **观测不阻塞会话**：等待/观测类操作（sleep 轮询、e2e_observe 长轮询、等就绪）一律后台 task（`run_in_background: true`），禁止前台 sleep 阻塞当前回合——占死主 agent 回合、不可并行、用户不可打断（integration-test-workflow Step 4 同步约束；依据坑 11/51/56 后台任务纪律）
- **观测定时机制 = CronCreate（pit82）**：spawn 后**建 CronCreate 定时任务**（如每 30s fire）→ cron fire 注入 prompt → 主 agent `e2e_observe` 看进度 → 提醒用户——**禁止 bash sleep+curl 轮询壳 API**（bash 脚本=一次性动作，监督=定时机制，两者分离；原项目坑 51-61 同源）。一次性查询仅限 spawn 后初始确认（e2e_observe 快照）

## 判定成功（端到端验证的观察标准）

你观察闭环，确认以下**确定性证据**出现（不凭"感觉完成了"）：

| 阶段 | 观察证据 |
|------|---------|
| goal 进入 | e2e_spawn 返回会话 id；会话 IDLE→RUNNING（壳状态机） |
| 执行 | e2e_observe 事件流出现小脑工具调用记录（非空转） |
| 迭代（如失败） | workflow 版本 vN→vN+1 + 变更历史（大脑自主修订） |
| 结论 | e2e_result 返回 errHits 确定性验收 + 壳结论 |
| 沉淀 | goal_memory/<主题>/pitfalls.md + audits/postmortem 存在 |

## 工具面参考（src/openhands-tools/）

- **e2e-mcp**（e2e_* 4 工具）：e2e_spawn / e2e_observe / e2e_intervene / e2e_result——主 agent 观测面
- **brain-link**（cu_* 11 工具）：大脑↔小脑协作通道——**你不需要、也看不到**（约束工具面）
- 服务拉起：`mytiny-service start`（含 screen-tools/e2e-mcp/agent-server 常驻）

## 与现有机制关系

| 机制 | 作用 |
|------|------|
| e2e-mcp 工具面 | 你的观测通道（只观测） |
| 官方 goal 循环 | 裁判（judge_goal + errHits 确定性验收） |
| brain-link | 大脑的协作通道（不挂你） |
| mytiny-service | 服务生命周期（App 级，程序化管控） |

> 参考源：designs/computer-use/e2e-supervision.md（v2 主 agent 观测者）——本项目移植为 skill 固化观测纪律
