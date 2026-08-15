# Instance Workflow: e2e-spawn-dual-mode — e2e_spawn 双模式（reuse/new）

> 创建日期: 2026-08-15 09:40
> 场景: 坑 100 根治——e2e_spawn 复用旧会话（139998f3）导致新 goal 注入旧上下文污染（大脑跳过三分屏、执行旧 goal）。根因 = brainStateDir 固定目录 + StateStore 磁盘恢复旧 session_id → run() 复用。方案：e2e_spawn 加 `mode` 参数（reuse 默认 / new 强制新建）。
> 当前阶段: Orient（Spec 阶段）
> 模板: develop-workflow（orient → design → implement → test → verify）

## 任务判据/验收要点（plan 63 聚焦版）

1. **e2e_spawn 加 `mode` 参数**：`reuse`（默认，现状——省 prefix cache）/ `new`（强制新建会话，干净上下文）
2. **new 模式 = per-spawn 唯一 stateDir**（方案 2）：每次 spawn 生成唯一目录（时间戳/随机后缀）→ StateStore 天然空 → sessionNew
3. **brain-session.json 共享路径不变**（brain-link hook 固定读 `{stateDir}/brain-session.json`——persist/clear 逻辑保持写共享位置，只改 client 的 stateDir）
4. **observe/intervene/result 定位不受影响**（brainClients Map 按 session_id keyed）
5. **回归**：new 模式 spawn → 新会话 id（非 139998f3）→ 大脑干净上下文执行 goal（三分屏正确搭屏）

## 关键决策/上下文

- 用户拍板（2026-08-15）："能不能e2e start有两种方式 一种是复用式 一种是new式的 能不能new的方式实现方案2"——双模式 + new 用方案 2（per-spawn 唯一目录）
- 坑 100 机制：brainStateDir()（e2e-mcp.ts:35-37）固定返回 `{stateDir}/e2e-mcp-brain` → StateStore 磁盘恢复旧 session_id → run()（commands.ts:125-127）复用
- 现有依赖：brainClients Map（session_id keyed）、persistBrainSession/clearBrainSession（共享 brain-session.json）、brain-link hook 读共享文件

## 待确认项

- [ ] spec 方案（mode 参数 + per-spawn 目录 + 共享文件保持）——用户已拍板方向
- [ ] 旧会话清理策略（new 模式后旧会话 139998f3 保留/删除）

## 环境事实

- plan 61/62 已提交；工具面确认更新（cu_schema/cu_act 含 double）
- e2e 会话 139998f3 反复复用（坑 100）；大脑被旧上下文污染
