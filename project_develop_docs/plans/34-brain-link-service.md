# Plan: 34-brain-link-service — 约束 1 落地：brain-link 服务托管 + 大脑/小脑 MCP 接线

> 创建日期: 2026-08-12 14:20
> 场景: 约束 2（e2e-mcp 托管，plan 33）落地后，大脑闭环仍缺两段接线——① 大脑会话（e2e_spawn 建）应挂 brain-link（cu_* 工具面）驱动小脑：`OH_BRAIN_MCP_CONFIG` 可配但 service 未注入；② 小脑会话（cu_run 建）应挂 screen-tools（screen_* 白名单）禁 bash 作弊：`OH_CEREBELLUM_MCP_CONFIG` 可配但默认空（types.ts 注释"screen 未移植"已过时，screen-tools 已托管 8123）。用户拍板先做约束 2 严格对齐原项目（已完成），本轮做约束 1。
> 状态：已完成（2026-08-12：委托 coder agent-117 实现 + 主 agent 验收（verify --strict 全绿 + 集成验证 start/双会话接线实证/stop 干净）+ 对抗式审查（agent-118 代码通过 3 🟡 处置 + agent-119 流程 🔴-1 pit80 落点 + 4 🟡 全处置）+ postmortem 成对落盘 audits/2026-08-12-brain-link-service-review.md + audits/2026-08-12-brain-link-service-postmortem.md）
> 关联 spec: `project_develop_docs/specs/computer-use/e2e-supervision.md`（2026-08-12 加「约束 1 落地登记」节）
> 关联 design: `project_develop_docs/designs/service-manager.md`（2026-08-12 加 brain-link 服务定义节）
> Blocked by: 无——可立即开工

## 变更范围

- `built-in-cli/service/service-manager.ts`：
  - PORTS 加 `brainLink: 8125`
  - serviceDefs 加 brain-link 服务项：key/command（node tsx `src/openhands-tools/brain-link.ts --http --port 8125`）/env（`OH_BASE_URL` 连壳 + `OH_PROJECT_ROOT` + `OH_CEREBELLUM_MCP_CONFIG` 指向 screen-tools 8123）/port/readyCheck（POST /mcp ping）
  - **e2e-mcp def env 加 `OH_BRAIN_MCP_CONFIG`**：指向 brain-link 8125（plan 33 登记"本阶段不注入"——本轮补上）
  - ORPHAN_PATTERNS 加 `brain-link\.ts`（防孤儿，坑 51）
  - 头注释更新（"brain-link 仍预留（待 http 化）"过时——brain-link.ts 已有 http 入口，本轮托管）
- `src/openhands-tools/types.ts`：注释更新（"screen 未移植默认不设"过时——screen-tools 已托管 8123，env 由 service 注入）
- `built-in-cli/service/service.test.ts`：brain-link def 测试（PORTS 8125 / def 存在 / env 含 OH_CEREBELLUM_MCP_CONFIG 指向 8123 / readyCheck）+ e2e-mcp def env 断言更新（含 OH_BRAIN_MCP_CONFIG 指向 8125）
- **不改动**：brain-link.ts（http 入口已有 + env 已读）、e2e-mcp.ts（createBrainClient 已读 OH_BRAIN_MCP_CONFIG）、screen-tools/screen-mcp、openhands-mcp
- **不做**：不做约束 3（三分屏）；不改大脑/小脑会话语义；不建用户级配置

## 验收标准（必填，可验证）

- [x] 1. `built-in-cli/service/service.test.ts` 新增 brain-link 用例全绿（PORTS 8125 / def env 含 OH_CEREBELLUM_MCP_CONFIG 指向 screen-tools 8123）+ e2e-mcp env 断言更新（OH_BRAIN_MCP_CONFIG 指向 brain-link 8125）+ 双 env 互斥反向断言（对抗式审查 🟡-3 补）
- [x] 2. `mytiny-service start` 拉起 brain-link（8125 active）；`mytiny-service status` 显示 brain-link；readyCheck 通过
- [x] 3. `mytiny-service stop` 干净（orphans 无 brain-link 残留）
- [x] 4. `npm run verify --strict` 全绿
- [x] 5. 集成验证：brain-link 作为托管服务可调——`POST 127.0.0.1:8125/mcp` ping + tools/list 含 cu_run（不依赖手工拉起）
- [x] 6. 双会话接线闭合（对抗式审查 🟡-1 补：约束 1 核心判据，实测通过）：`e2e_spawn` 建大脑会话成功，壳侧会话 `agent.mcp_config` 含 `brain_link`（→ http://127.0.0.1:8125/mcp）；`cu_run` 建小脑会话成功，壳侧会话 `agent.mcp_config` 含 `screen_tools`（→ http://127.0.0.1:8123/mcp）——两 env 接线均实证生效

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（约束 1 落地登记 specs/computer-use/e2e-supervision.md——状态列已完成）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-12-brain-link-service-review.md）
- [x] postmortem 已落盘 audits/（成对：2026-08-12-brain-link-service-postmortem.md）
- [x] 文档三件套一致（spec/design/plan——含对抗式审查 🟡 处置：design 已知限制登记/验收 6 强化/Step 3 pit80 前置）
- [x] 模块 README 同步（built-in-cli/service/README.md——注册表加 brain-link + e2e-mcp env 更新；src/openhands-tools/README.md env 行同步）
- [x] AGENTS.md 结构树同步（service 行 brain-link 8125 描述 + openhands-tools 行 brain-link 托管）
- [x] pit80 预防落点兑现（e2e-function-acceptance 模板 Step 2 前置 + pit80 文件更新标注）

## 前置条件

- [x] spec 已确认（2026-08-12 更新，约束 1 落地登记节）
- [x] design 已确认（2026-08-12 更新，brain-link 服务定义节）
- [x] 用户拍板：约束 1 在约束 2 之后做（先对齐原项目，再补双会话接线）

## 分步执行

### Step 1: 委托 coder 实现（service-manager 加 brain-link + 双 env 接线 + 测试 + types 注释）

- 文件：`built-in-cli/service/service-manager.ts`、`src/openhands-tools/types.ts`、`built-in-cli/service/service.test.ts`
- 改动：PORTS 加 8125；serviceDefs 加 brain-link（env 含 OH_CEREBELLUM_MCP_CONFIG 指向 screen-tools 8123）；e2e-mcp def env 加 OH_BRAIN_MCP_CONFIG 指向 brain-link 8125；ORPHAN_PATTERNS 加 brain-link\.ts；头注释更新；types.ts 注释同步；测试加 brain-link def 用例 + e2e-mcp env 断言更新
- 验证：`npm test` + `npm run verify --strict`
- 回滚方式：git revert 实现 commit

### Step 2: 主 agent 验收

- 文件：git diff 审查（范围不越界——只 service-manager + types.ts + service.test）
- 验证：verify --strict + 代码审查（env JSON 结构正确、ORPHAN_PATTERNS 精确匹配、无脑配置泄漏）

### Step 3: 服务验证（集成测试）

- **前置（pit80 同源，对抗式审查 🔴-1 补）**：检查 `.mypi/openhands/e2e-mcp-brain/engine.state` 的 `execution_status`，非 `idle` → 重置为 idle（e2e_spawn 前置——pit80：上次实验状态残留会导致 e2e_spawn 报"goal 要求状态 ∈ [idle]"）
- 动作：`mytiny-service start` → status 看 brain-link active → `POST 127.0.0.1:8125/mcp` ping + tools/list 含 cu_run → **双会话接线闭合验证**：`e2e_spawn` 建大脑会话 → 查壳侧会话 `agent.mcp_config` 含 `brain_link`；`cu_run` 建小脑会话 → 查壳侧会话 `agent.mcp_config` 含 `screen_tools` → `mytiny-service stop` 干净
- 验证：三判据全绿（start 拉起 / 可调 / stop 无孤儿）+ 双会话接线实证（验收 6）

### Step 4: 对抗式审查 + postmortem

- 文件：`project_develop_docs/audits/2026-08-12-brain-link-service-review.md` + `project_develop_docs/audits/2026-08-12-brain-link-service-postmortem.md`（真实路径，禁花括号）
- 验证：checklist 全勾 → plan 状态改"已完成"
