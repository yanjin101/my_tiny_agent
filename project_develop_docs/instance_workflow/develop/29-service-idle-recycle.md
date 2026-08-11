# Instance Workflow: 29-service-idle-recycle — agent-server 空闲回收（watchdog 常驻轮询）

> 创建日期: 2026-08-11 20:08
> 场景: 任务级执行依据（develop-workflow Step 0 实例化）——plan ticket 管项目级状态，本文件管任务级执行聚焦（防丢失/防跑偏）。

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | ✅ 已完成（spec 决策表登记"空闲回收"2026-08-11） |
| Design | ✅ 已完成（design watchdog 章节 + 架构图） |
| Plan | ✅ 已完成（plan 29 批准 + 认领 + 标"已完成"） |
| Implement | ✅ 已完成（委托 coder agent-100 + agent-102 处置 F1-F6，验收真实冒烟通过） |
| Review | ✅ 已完成（对抗式审查 agent-101：🔴1 F1 + 🟡5 全处置） |
| Verify | ✅ 已完成（verify 全绿 + 增量补拉真实冒烟 mode:incremental + postmortem 成对） |

## 本任务判据/验收要点（plan 29 聚焦版）

1. `idle-watchdog.ts` 存在：轮询 `/server_info` idle_time（30s 间隔）；`SERVICE_IDLE_TIMEOUT_SECONDS` 默认 600；超时 → taskkill agent-server（按 pid 文件）+ 移除 pid 文件条目；信号兜底
2. `service start`（agent-server 配置）后 pid 文件含 `idle-watchdog` 条目 + 进程存活
3. `service stop` 杀干净（含 idle-watchdog）+ 孤儿兜底
4. service.test 新增断言通过；全量 verify --strict 全绿
5. 文档一致（README env + AGENTS.md 结构树 + spec/design 回查）
6. 对抗式审查 + postmortem 成对

## 关键决策/上下文（防压缩丢失）

- **拍板（2026-08-11 用户）**：watchdog 常驻进程 + 仅回收 agent-server + 默认阈值 10min（`SERVICE_IDLE_TIMEOUT_SECONDS` 可配）
- **取证（agent-99，openhands-sdk 源码）**：
  - `/server_info`（`server_details_router.py:117`）：`idle_time = now - _last_event_time`（空闲秒数，int）
  - 轮询自身不刷新空闲钟（server_details 系列端点不调 `update_last_execution_time`）
  - ACP 30s 节流心跳（`acp_agent.py:240-243`）——干活时 idle_time 不增
  - 官方回收 = 外部编排层轮询杀 pod（runtime-api ~20min，`event_service.py:877` 注释）——service manager 复刻
  - agent-server 无自退参数——kill 全在外部编排
- **形态**：watchdog 归 service 管（pid 文件 key `idle-watchdog` + stop 杀 + ORPHAN_PATTERNS 加 `idle-watchdog`）；壳地址 env `SHELL_API_BASE` 默认 `http://127.0.0.1:8000`
- **回收后**：pid 文件移除 agent-server 条目 → 下次 `service start` 重新拉起（按需自动拉起不做）

## 待确认项

- [ ] 无（设计已拍板；实现细节委托 coder 按现有 service 模式）

## 参考（委托任务书素材）

- `built-in-cli/service/service-manager.ts`（现有 start/stop/serviceDefs/ORPHAN_PATTERNS 模式）
- `built-in-cli/service/brain-dashboard-server.ts`（node:http 零依赖服务入口 + 信号兜底模式，plan 28）
- spec/design service-manager（空闲回收章节）
