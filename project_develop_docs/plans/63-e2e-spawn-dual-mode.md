# Plan: 63-e2e-spawn-dual-mode — e2e_spawn 双模式（reuse/new）

> 创建日期: 2026-08-15 09:40
> 场景: 坑 100 根治——e2e_spawn 复用旧会话导致新 goal 注入旧上下文污染（大脑跳过三分屏）。加 `mode` 参数：reuse（默认现状）/ new（per-spawn 唯一 stateDir 强制新建）。
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/computer-use/e2e-spawn-dual-mode.md`
> 关联 design: `project_develop_docs/designs/computer-use/e2e-spawn-dual-mode.md`
> Blocked by: 无——可立即开工（plan 62 已完成）

## 变更范围
- 修改：`src/openhands-tools/e2e-mcp.ts`（e2e_spawn 加 mode 参数 + brainStateDir per-spawn 唯一化 + client 工厂调整）
- 修改：`src/openhands-tools/types.ts`（e2e_spawn schema 加 mode 枚举——若 schema 在 e2e-mcp.ts 则改那里）
- 测试：e2e-mcp.test.ts（mode 参数断言 + new 模式目录唯一 + 复用模式不变）
- 不改动：brain-link / brain-save / screen-mcp / screen-tools（brain-session.json 共享路径保持）

## 验收标准（必填，可验证）
- [x] 1. e2e_spawn `mode: "new"` → 每次返回**不同** session_id（新建会话——测试断言唯一目录 → StateStore 空 → sessionNew）
- [x] 2. e2e_spawn `mode: "reuse"`（默认缺省）→ 复用现状（固定目录，行为零变化——测试 5 对比验证）
- [x] 3. new 模式 per-spawn 唯一 stateDir（时间戳+随机后缀，测试断言目录不同）
- [x] 4. brain-session.json 仍写共享路径 `{stateDir}/brain-session.json`（测试断言不含唯一后缀）
- [x] 5. observe/intervene/result 用返回的 session_id 能定位（brainClients Map 按 session_id keyed 不变）
- [x] 6. npm run verify 全绿（typecheck + 全量测试 + check 25 项；transport-openhands flaky 重跑确认）
- [x] 7. 非法 mode 显式 throw（审查 W1 修复——防"静默降级 reuse"复现坑 100）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）
- [x] 决策变更已同步 spec（mode 参数 + per-spawn 目录 + 共享路径保持）
- [x] 对抗式审查已执行（`project_develop_docs/audits/plan-63-e2e-spawn-dual-mode-review.md`，结论回填：W1 mode throw + W2 README + W3 资源累积登记）
- [x] postmortem 已落盘 audits/（`project_develop_docs/audits/postmortem-2026-08-15-plan63-e2e-spawn-dual-mode.md`）
- [x] 文档三件套一致 / 模块 README 同步（README 补 mode 参数，审查 W2）/ AGENTS.md 结构树+移植节奏同步

## 遗留（W3 登记——后续 plan）
- new 模式唯一目录 + 旧 transport 资源累积（每次 new spawn 生成唯一目录 + 旧 client transport 不 close）——清理策略另议（plan 64 候选）

## 前置条件
- [x] spec 已确认（用户拍板：双模式 + new 用方案 2）
- [ ] design 已确认

## 分步执行

### Step 1: spec
- 文件：`project_develop_docs/specs/computer-use/e2e-spawn-dual-mode.md`
- 改动：mode 参数定义 + new 模式机制（per-spawn 唯一目录）+ 共享文件保持
- 验证：check --strict 绿

### Step 2: design
- 文件：`project_develop_docs/designs/computer-use/e2e-spawn-dual-mode.md`
- 改动：mermaid（spawn 流程 reuse vs new）+ 目录唯一化实现点 + brainClients Map/共享文件对齐
- 验证：check --strict 绿

### Step 3: implement（委托 coder）
- 文件：e2e-mcp.ts + types.ts（或 schema 位置）
- 改动：mode 参数 + brainStateDir 唯一化（new 模式）+ persist/clear 跟随
- 验证：typecheck + 测试
- 回滚：git revert

### Step 4: test
- 验证：npm test 全绿

### Step 5: verify + 端到端回归
- 验证：npm run verify --strict + new 模式 spawn → 新会话干净上下文（大脑三分屏正确执行）
