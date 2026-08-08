# Plan: e2e 观测机制实现（v2 观测者 + 裁判抽离）

> 创建日期: 2026-08-07 08:40
> 修订日期: 2026-08-07（v2：观测者定位 + 裁判职责抽离，依据 spec v2 / design v2）
> 场景: 按 spec v2 + design v2 实现 e2e 观测机制——主 agent 观测者、裁判职责抽离给官方 goal 循环 + errHits、e2e MCP 观测工具面
> 状态：待实施
> 关联 spec: specs/computer-use/e2e-supervision.md
> 关联 design: designs/computer-use/e2e-supervision.md
> Blocked by: 无——可立即开工（spec/design v2 已确认）

## 变更范围

- 新增：`openhand_service/tools/e2e-mcp.ts`（v2 语义：观测工具面）、`openhand_service/tools/e2e-mcp.test.ts`
- 修改：`infra/service-manager.mts`（serviceDefs 加 e2e-mcp :8126）、`.kimi-code/mcp.json`（注册 e2e，移除 brain-control）、`computer-use-screen-operator/SKILL.md`（升级观测者定位）
- 不改动：大脑工具面（brain-control cu_*）、小脑（screen-tools screen_*）、官方 goal 状态机（GoalController/judge_goal 官方实现）

## 验收标准（必填，可验证）

- [ ] 1. `e2e-mcp.ts` 4 工具按 v2 语义：`e2e_spawn`（建大脑给 goal，官方 goal 循环）/ `e2e_observe`（进度快照，无副作用）/ `e2e_intervene`（**仅用户叫停终止**：stop_goal/abort/finish，无自主介入语义）/ `e2e_result`（final_response + errHits 程序判定 + goal_memory 复盘确认）
- [ ] 2. service-manager 加 `e2e-mcp` 长驻（:8126，service start 后监听）
- [ ] 3. 主 agent 工具面只含 e2e_*（`.kimi-code/mcp.json` 无 brain-control）——越权形态消灭
- [ ] 4. skill 升级观测者定位：不自主判停滞、cron 只做空闲唤醒提醒、工具面约束（只用 e2e 工具）
- [ ] 5. **e2e 闭环：e2e_result 返回 errHits 非空**（核心验收）
- [ ] 6. 单元测试（4 工具 mock）+ `npm test` 全绿 + `npm run check` 全绿 + 无孤儿进程

## 前置条件

- [x] spec v2 已确认（观测者 + 裁判抽离 + Out of Scope + 测试接缝）
- [x] design v2 已确认（含 mermaid 架构图/时序图，3/3 校验过）

## 分步执行

### Step 1: 实现 e2e-mcp.ts（v2 语义）

- 文件：`openhand_service/tools/e2e-mcp.ts`
- 改动：复用 `createOpenHandsClient`（连壳）+ `http-mcp.ts`（传输）+ 官方 goal 端点（goalStart/goalStop/goalResume/agent_final_response）；4 工具按 v2 语义实现——`e2e_intervene` 只暴露终止类 action，不含"判停滞介入"逻辑
- 验证：`npx tsx openhand_service/tools/e2e-mcp.ts --http --port 8126` 启动 + tools/list 返回 4 个 e2e_* + 参数 schema

### Step 2: service-manager 加 e2e-mcp

- 文件：`infra/service-manager.mts`
- 改动：serviceDefs 加 `e2e-mcp`（:8126，tsx e2e-mcp.ts --http，pid 文件 + 端口就绪）
- 验证：`service start` 后 :8126 监听 + service status 显示 e2e-mcp

### Step 3: 主 agent 注册 e2e（约束工具面）

- 文件：`.kimi-code/mcp.json`
- 改动：加 `e2e`（http url :8126），**移除 brain-control**
- 验证：主 agent 会话工具面 = e2e_*（无 cu_*/screen_*）——需新会话生效（kimi 配置重载）

### Step 4: skill 升级（观测者定位）

- 文件：`computer-use-screen-operator/SKILL.md`
- 改动：角色改"观测者，不是裁判、不是执行者"；流程 = service start → e2e_spawn → 和用户一起 e2e_observe → 用户叫停时 e2e_intervene → e2e_result → service stop；工具面约束（只能用 e2e 工具）；**不自主判停滞**（cron 只做空闲唤醒提醒）
- 验证：skill 文档自洽 + 读一遍无 v1 监督语义残留

### Step 5: 测试

- 文件：`openhand_service/tools/e2e-mcp.test.ts`
- 改动：4 工具 mock 测试（spawn/observe/intervene/result 的 client 调用断言，重点：intervene 无自主介入路径）；集成：service start 后 e2e MCP tools/list 只有 e2e_*（无 cu_*/screen_*）
- 验证：`npm test` 全绿 + `npm run check` 全绿

### Step 6: e2e 验证（观测闭环，核心验收）

- 动作：service start → e2e_spawn（goal：检测 mermaid 渲染错误，errHits 非空）→ 和用户一起 e2e_observe 看进度 → 大脑 cu_* 闭环 → e2e_result 收结论
- 验证：e2e_result.errHits 非空 + goal_memory 复盘落盘确认 + service stop 无残留进程

## 回滚预案

- Step 1-2 是新增（e2e-mcp.ts + service def）——可回退（删文件/去 def）
- Step 3（.kimi-code/mcp.json）改动小——可恢复（brain-control 加回）
- Step 4（skill）——git 还原
- 每步验证失败即停，报告后再继续
