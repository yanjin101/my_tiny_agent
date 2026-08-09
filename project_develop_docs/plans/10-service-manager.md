# Plan: 10-service-manager — App 级进程管理 CLI（长驻服务统一 start/stop/status）

> 创建日期: 2026-08-09 23:50
> 场景: 用户拍板方案 B（2026-08-09，"认可 开始吧"）——移植参考源 `infra/service-manager.mts`（344 行）为独立 CLI `built-in-cli/service/`。核心：screen 工具服务常驻（实测 40 倍加速）+ 进程生命周期程序化管控（坑 51/55：不靠 agent 自觉拉起/关闭）。
> 状态：已完成（2026-08-09 全部验收达成；11 测试绿 + 真实冒烟 start/status/stop 全过，含 pidDescendsFrom 进程树实测；package.json bin + cli-contract 已登记；对抗式审查 agent-24 代码/spec 无🔴 5🟡 + agent-25 文档/流程无🔴 6🟡 已处置，审查报告落盘 audits/2026-08-09-service-manager-review.md）
> 关联 spec: `project_develop_docs/specs/modules/service-manager.md`
> 关联 design: `project_develop_docs/designs/service-manager.md`
> Blocked by: 08-screen-tools（已完成）——screen-tools http 常驻入口已就位，service 管理它

## 变更范围

**新增 `built-in-cli/service/`**（独立 CLI，CLI Harness 标准）：
- `types.ts` — ServiceProc/PidFile（模块类型单一事实源）
- `service-manager.ts` — 移植参考源（服务定义/pid 文件/端口预检/进程树判断/孤儿清理/start/stop/status）
- `bin.js` — CLI 入口（start/stop/status/help --json）
- `service.test.ts` — mock 单测（pid 读写/端口预检/进程树/孤儿枚举）
- `README.md` — 模块认知

**改动**：
- `package.json` — bin 加 `mytiny-service`（指向 built-in-cli/service/bin.js）
- `AGENTS.md` — 结构树补 `built-in-cli/service/`；机制设计哲学表（CLI 行）补 service 例子或注明
- `project_develop_docs/specs/project/check.config.json` — module-boundaries 红线：built-in-cli/service 零依赖（如需）
- 环境：`.mypi/service/`（pid 文件落点）

**不改动**：src/screen-tools（入口已就位，service 只管拉起）；src/openhands-cli（保持不依赖 service，08 裁剪延续）；src/（service 不 import 业务模块）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含新 CLI）
- [x] `npm run test` 通过（service.test.ts 全绿 + 原有测试不回归）
- [x] `npm run check` 通过（module-structure：types.ts 存在；no-user-path 零违规）
- [x] `npm run verify` 通过
- [x] service.test.ts 全绿：pid 文件读写 / 端口预检（portListenPids mock）/ 进程树判断（pidDescendsFrom mock）/ 孤儿枚举（killOrphans mock execFile）/ start 防重（ERR_SERVICE_RUNNING）
- [x] 真实冒烟（Windows）：`mytiny-service start`（screen-tools 拉起 → http://127.0.0.1:8123/mcp 可达 → pid 文件存在）→ `mytiny-service status`（alive true）→ `mytiny-service stop`（进程树无残留，含 spawn 的 screen-mcp 引擎子进程）
- [x] agent-server 服务定义存在（外部 SDK 引用，readyCheck 探测 8000，不搬代码）
- [x] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" built-in-cli/service/` 零命中
- [x] 坑 51/55/57 预防保留（Start-Process 脱离 / readyCheck 后 PID 校验 / 端口预检 / 孤儿兜底）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表——B1 范围/外部引用/独立 CLI/不靠自觉 已登记）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（built-in-cli/service/README）
- [x] AGENTS.md 结构树 + 机制表同步
- [x] 坑记录分流（坑 51/55/57 预防保留；Start-Process 脱离/孤儿清理/PID 校验进 reviewer 已知坑）

## 实施步骤（分步，每步可验证）

### 步骤 1：移植核心（service-manager.ts + types.ts）
- [x] 复制参考源 `infra/service-manager.mts` 核心逻辑（服务定义/pid 文件/端口预检/进程树/孤儿/start/stop/status）
- [x] 适配：路径硬编码 → env（SERVICE_PROJECT_ROOT）；OPENHANDS_SDK → SERVICE_AGENT_SERVER_PY env；pid 文件 → .mypi/service/；去掉 computer-use 特定逻辑（engine.facts 清理等）

### 步骤 2：CLI（bin.js）
- [x] CLI 入口：start/stop/status/help --json（CLI Harness 标准，JSON-out 契约）
- [x] package.json bin 加 mytiny-service

### 步骤 3：测试 + 冒烟
- [x] service.test.ts（mock 单测）
- [x] 真实冒烟：start → status → stop（screen-tools 拉起/活性/杀整树）
- [x] run-all 注册 + verify 全绿

### 步骤 4：集成
- [x] AGENTS.md 结构树 + module-boundaries 红线（如需）
- [x] `npm run verify` 全绿 + 冒烟复跑

## 回滚方案

- built-in-cli/service/ 独立目录，回退 = 删目录 + package.json bin + AGENTS.md 树条目（不影响 src/ 与既有 CLI）
