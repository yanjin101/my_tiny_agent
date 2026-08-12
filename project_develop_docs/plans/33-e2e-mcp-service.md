# Plan: 33-e2e-mcp-service — 主 agent 挂载 e2e MCP（约束 2 落地）

> 创建日期: 2026-08-12 11:00
> 场景: 三重程序化约束（小脑白名单/主 agent 观测工具面/三分屏）调研后，先做约束 2——spec「主 agent 只挂 e2e MCP」（越权形态程序化消灭）代码未接线：e2e-mcp 有实现（4 工具 + http 入口）但 service 不托管、主 agent 无 mcp.json。用户拍板主 agent = kimi code（用户对话端），走原项目路线（参考源 `infra/service-manager.mts` e2e-mcp 服务定义 + 项目级 `.kimi-code/mcp.json`，参考源 = MYPI_REF）。
> 状态：已完成（2026-08-12：委托 coder agent-115 实现 + 主 agent 验收（verify --strict 全绿 + 集成验证 start/可调/stop 干净）+ 对抗式审查 agent-116（通过，无 🔴，4 🟡 全处置）+ postmortem 成对落盘 audits/2026-08-12-e2e-mcp-service-review.md + audits/2026-08-12-e2e-mcp-service-postmortem.md）
> 关联 spec: `project_develop_docs/specs/computer-use/e2e-supervision.md`（2026-08-12 加「落地登记」节）
> 关联 design: `project_develop_docs/designs/service-manager.md`（2026-08-12 加 e2e-mcp 服务定义节）
> Blocked by: 无——可立即开工

## 变更范围

- `built-in-cli/service/service-manager.ts`：
  - PORTS 加 `e2eMcp: 8126`
  - serviceDefs 加 e2e-mcp 服务项（key/command/args/env/port/readyCheck——对齐原项目模式，env 只注入 OH_BASE_URL + OH_PROJECT_ROOT，**不注入 OH_BRAIN_MCP_CONFIG**）
  - ORPHAN_PATTERNS 加 `e2e-mcp`（防孤儿进程，坑 51）
  - 头注释更新（"brain-link/e2e-mcp 服务定义（本项目无此进程）"→ e2e-mcp 已托管，brain-link 仍预留）
- 新建 `<项目根>/.kimi-code/mcp.json`：`{"mcpServers": {"e2e": {"transport": "http", "url": "http://127.0.0.1:8126/mcp"}}}`
- `built-in-cli/service/service.test.ts`：e2e-mcp 服务定义测试（PORTS 8126 / def 存在 / env 注入正确 / readyCheck）
- **不改动**：e2e-mcp.ts（代码已完整）、brain-link（约束 1 的事）、openhands-mcp、其他服务
- **不做**：不注入 OH_BRAIN_MCP_CONFIG（约束 1）；不做三分屏（约束 3）；不建用户级 mcp.json（只项目级）

## 验收标准（必填，可验证）

- [x] 1. `mytiny-service start` 拉起 e2e-mcp（8126 active）；`mytiny-service status` 显示 e2e-mcp；readyCheck 通过
- [x] 2. `mytiny-service stop` 干净（orphans 无 e2e-mcp 残留）
- [x] 3. `.kimi-code/mcp.json` 存在且内容正确（e2e server → http://127.0.0.1:8126/mcp）
- [x] 4. `npm run verify --strict` 全绿（含 service.test 新增 e2e-mcp 用例）
- [x] 5. e2e-mcp 作为托管服务可调：`POST 127.0.0.1:8126/tools/call` e2e_observe 返回（不依赖手工拉起）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（约束 2 落地登记 specs/computer-use/e2e-supervision.md）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-12-e2e-mcp-service-review.md）
- [x] postmortem 已落盘 audits/（成对：2026-08-12-e2e-mcp-service-postmortem.md）
- [x] 文档三件套一致（spec/design/plan）
- [x] 模块 README 同步（built-in-cli/service/README.md——注册表加 e2e-mcp + ORPHAN_PATTERNS 节）
- [x] AGENTS.md 结构树同步（service 行 e2e-mcp 描述 + openhands-tools 行 e2e-mcp 例外）

## 前置条件

- [x] spec 已确认（2026-08-12 更新，check 通过）
- [x] design 已确认（2026-08-12 更新，check 通过）
- [x] 用户拍板：主 agent = kimi code + 先做约束 2 + 严格对齐原项目

## 分步执行

### Step 1: 委托 coder 实现（service-manager 加 e2e-mcp + mcp.json + 测试）

- 文件：`built-in-cli/service/service-manager.ts`、新建 `.kimi-code/mcp.json`、`built-in-cli/service/service.test.ts`
- 改动：PORTS 加 8126；serviceDefs 加 e2e-mcp（对齐原项目 `service-manager.mts:114-139`：key/command/args/env/port/readyCheck——env 只 OH_BASE_URL + OH_PROJECT_ROOT）；ORPHAN_PATTERNS 加 e2e-mcp；头注释更新；测试加 e2e-mcp def 用例
- 验证：`npm test` + `npm run verify --strict`
- 回滚方式：git revert 实现 commit

### Step 2: 主 agent 验收

- 文件：git diff 审查（范围不越界——只 service-manager + mcp.json + 测试）
- 验证：verify --strict + 代码审查（env 注入正确、readyCheck 对齐、无 OH_BRAIN_MCP_CONFIG 泄漏）

### Step 3: 服务验证（集成测试）

- 动作：`mytiny-service start` → status 看 e2e-mcp active → `POST 127.0.0.1:8126/tools/call` e2e_observe 可调 → `mytiny-service stop` 干净
- 验证：三判据全绿（start 拉起 / 可调 / stop 无孤儿）

### Step 4: 对抗式审查 + postmortem

- 文件：`project_develop_docs/audits/2026-08-12-e2e-mcp-service-review.md` + `project_develop_docs/audits/2026-08-12-e2e-mcp-service-postmortem.md`（真实路径，禁花括号）
- 验证：checklist 全勾 → plan 状态改"已完成"
