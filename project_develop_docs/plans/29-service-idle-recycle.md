# Plan: 29-service-idle-recycle — agent-server 空闲回收（watchdog 常驻轮询）

> 创建日期: 2026-08-11 19:07
> 场景: 架构梳理确认"service manager = 外部编排器，管 agent-server 进程 + 空闲回收"方向（用户认可）；取证 openhands-sdk `/server_info` 有 `idle_time`（空闲秒数，轮询不刷新空闲钟）。用户拍板（2026-08-11）：watchdog 常驻进程 + 仅回收 agent-server + 默认阈值 10min（可配）。
> 状态：已完成（2026-08-11 委托 coder agent-100 实现 + 主 agent 验收（verify 全绿 + 真实冒烟：5s 阈值完整回收 agent-server、常驻保留、增量补拉恢复）+ 对抗式审查 agent-101（🔴1 F1 增量补拉 + 🟡5 全处置，委托 agent-102）+ 复验（typecheck 修复 + 增量补拉真实冒烟 mode:incremental）+ postmortem 成对落盘 audits/2026-08-11-service-idle-recycle-{review,postmortem}.md）
> 关联 spec: `project_develop_docs/specs/modules/service-manager.md`（决策表已登记"空闲回收"）
> 关联 design: `project_develop_docs/designs/service-manager.md`（已加 watchdog 章节）
> Blocked by: 无（基于 service-manager 现有 start/stop/status）

## 变更范围

- 新增（watchdog 常驻进程）：
  - `built-in-cli/service/idle-watchdog.ts`（node:http 零依赖）：轮询 agent-server `/server_info` 的 `idle_time`（间隔 30s）→ 超时（`SERVICE_IDLE_TIMEOUT_SECONDS` 默认 600）→ taskkill agent-server 进程（按 pid 文件 PID）→ 从 pid 文件移除 agent-server 条目 → 自身退出（回收完成即任务结束）或持续轮询（若 agent-server 被重新拉起）
- 修改（service-manager.ts）：
  - `serviceStart`：agent-server 配置时**附带拉起 idle-watchdog**（Start-Process，pid 文件 key `idle-watchdog` 记录 PID；watchdog 无 readyCheck 端口）
  - `serviceStop`：杀整树覆盖 idle-watchdog（pid 文件已有 + `ORPHAN_PATTERNS` 加 `idle-watchdog`）
  - env：`SERVICE_IDLE_TIMEOUT_SECONDS`（传给 watchdog）
- 修改（service.test.ts）：watchdog 服务定义/拉起断言 + watchdog 轮询逻辑单测（mock fetch：idle_time 超阈值 → 调 stop 调用；未超 → 继续）
- 文档同步（主 agent）：
  - `built-in-cli/service/README.md`（env 表 + watchdog 说明）
  - `AGENTS.md` 结构树 service 描述补 idle-watchdog
  - spec/design 已更新（回查一致）

- **实现方式：委托 coder subagent**（service 模块 agent.md 无——用 spec/design + README 作任务书；built-in-cli/service 是独立包，任务书 = service-manager.ts 现有模式）
- **不改动**：screen-tools/openhands-mcp/brain-dashboard 服务定义；agent-server SDK；openhands-client

## 验收标准（必填，可验证）

- [x] 1. `idle-watchdog.ts` 存在：轮询 `/server_info` idle_time；`SERVICE_IDLE_TIMEOUT_SECONDS` 默认 600；超时 → taskkill agent-server（按 pid 文件）+ 移除 pid 文件条目；watchdog 自身进程归 service 管（pid 文件 + stop 杀 + ORPHAN_PATTERNS）
- [x] 2. `service start`（agent-server 配置）后 pid 文件含 `idle-watchdog` 条目；watchdog 进程存活
- [x] 3. `service stop` 杀干净（含 idle-watchdog）+ 孤儿兜底（手动起 watchdog → stop → 被杀）
- [x] 4. 测试绿：service.test 新增 watchdog 断言通过；全量 `npm run verify --strict` 全绿（含 check 25 项）
- [x] 5. 文档一致：README env 表 + AGENTS.md 结构树同步；spec/design 回查一致
- [x] 6. 对抗式审查 + postmortem 闭环（audits 成对）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（空闲回收三选已登记 2026-08-11）
- [x] 对抗式审查已执行（审查报告落盘 audits/）
- [x] postmortem 已落盘 audits/（成对）
- [x] 文档三件套一致（spec/design/plan）
- [x] 模块 README 同步（service README）
- [x] AGENTS.md 结构树同步（service 描述补 idle-watchdog）

## 前置条件

- [x] spec 已确认（用户拍板：watchdog 常驻 + 仅 agent-server + 10min 阈值，2026-08-11）
- [x] design 已确认（watchdog 章节 + 架构图）

## 分步执行

### Step 1: 实现 idle-watchdog（委托 coder）

- `built-in-cli/service/idle-watchdog.ts`：
  - 轮询 agent-server `/server_info`（壳地址 env `SHELL_API_BASE` 默认 `http://127.0.0.1:8000`），间隔 30s
  - `idle_time`（字段取证：`idle_time` 秒数）> `SERVICE_IDLE_TIMEOUT_SECONDS`（默认 600）→ 回收
  - 回收动作：读 pid 文件取 agent-server PID → taskkill /T → 从 pid 文件移除 agent-server 条目 → watchdog 退出（回收完成）
  - 壳不可达（agent-server 已死/未起）→ 不报错，继续轮询（或按 pid 文件判断 agent-server 已停则退出）
  - 信号兜底（SIGINT/SIGTERM 防孤儿，坑 51）
- `service-manager.ts`：start 附带拉起 watchdog（pid 文件 key `idle-watchdog`）；ORPHAN_PATTERNS 加 `idle-watchdog`；env `SERVICE_IDLE_TIMEOUT_SECONDS` 透传
- `service.test.ts`：watchdog 定义断言（start 后 pid 文件含 idle-watchdog）+ watchdog 轮询单测（mock fetch：超阈值 → taskkill 调用 + pid 文件更新；未超 → 不调）

### Step 2: 文档同步（主 agent）

- service README env 表 + watchdog 说明；AGENTS.md 结构树 service 描述补 idle-watchdog
- 验证：grep / check 全绿

### Step 3: 全量验证 + 审查 + 闭环

- `npm run verify`（--strict）全绿 → 双路对抗式审查 → 处置 → postmortem → 勾 checklist → 标"已完成" → 提交
