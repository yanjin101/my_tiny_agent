# 审查报告：2026-08-11 plan 29（agent-server 空闲回收 watchdog）对抗式审查

> 创建日期: 2026-08-11 20:37
> 场景: plan 29（watchdog 空闲回收）实现后的对抗式审查（Review 阶段，只读 explore agent-101）——审查对象 = coder agent-100 实现（idle-watchdog.ts + service-manager.ts + service.test.ts）。处置由 agent-102 完成，postmortem 见成对文件。

## 审查结论

实现质量扎实（watchdog 五分支逻辑正确、回收粒度精确、模块边界干净、零依赖、信号兜底、mock 覆盖全）。**核心问题 = 闭环断裂（F1）**：回收动作正确，但"回收 → 下次 start 重拉"恢复路径被既有防重逻辑阻断——真实冒烟只验证了回收没验证恢复。

## 分级问题 + 处置

### 🔴 必须修（1 项，已处置）

| # | 问题 | 处置 |
|---|------|------|
| F1 | 回收后"下次 service start 重新拉起"不可达——watchdog 移除 agent-server 条目后其他服务存活，serviceStart 防重（任一存活 → ERR_SERVICE_RUNNING）阻断增量恢复 | ✅ serviceStart 三态判定：全活 → RUNNING（防重保留）/ **部分活 → 增量补拉**（存活跳过 + 缺失补拉 agent-server+idle-watchdog，写回 pid 文件保留原 PID + 原 started_at）/ 全死 → stale 清理全量。真实冒烟验证：回收后 start → mode:incremental + 常驻 PID 不变 + 缺失补拉 |

### 🟡 应修（5 项，全部处置）

| # | 问题 | 处置 |
|---|------|------|
| F2 | taskkill 失败 ≠ 进程已死——catch 吞所有失败统一移除条目（活进程脱离管理） | ✅ Get-Process 确认：活 → 保条目 + 记 stderr + 下轮重试；死 → 移除 + recycled |
| F3 | watchdog fetch 无超时（壳挂起 → tick 永不返回 → 轮询停摆） | ✅ `AbortSignal.timeout(5000)` 超时按壳不可达处理 |
| F4 | env 数值未校验（空串 → 阈值 0 立即回收误杀；NaN → 永不回收） | ✅ `parsePositiveNumber`（Number.isFinite && > 0）非法回退默认 |
| F5 | ORPHAN_PATTERNS 加 `idle-watchdog` 裸词（pit 79 教训未对齐——宽泛词误伤无关进程） | ✅ 精确化 `idle-watchdog\.ts` + 手动枚举验证（空） |
| F6 | IDLE_WATCHDOG_INTERVAL_MS 未登记文档 | ✅ README env 表补齐（主 agent） |

### 💭 建议（暂缓）

- F7 watchdog 自身 pid 条目残留（回收退出后自删）；F8 壳不可达永续轮询（连续 N 次确认死 → 清理）；F9 pid 文件非原子写（与 stop 竞态低危）；F10 测试缺 taskkill 失败/异常路径（F2 修复已顺带补）；F11 readyCheck 失败时已拉起进程无 pid 文件（预存在，非本 plan 引入）

## plan 29 验收标准核对（审查时点 + 处置后）

1. idle-watchdog 存在 + 轮询/阈值/回收 ✅（⚠️ F1 恢复路径修复后闭环完整）
2. start 后 pid 文件含 idle-watchdog ✅（mock + 真实冒烟）
3. stop 杀干净（含 watchdog）+ 孤儿兜底 ✅（代码路径 + ORPHAN_PATTERNS 测试 + 真实 stop exit 0）
4. 测试绿 + verify 全绿 ✅（处置后全量 verify exit 0，service 29 测试）
5. 文档一致 ✅（README env + AGENTS.md 结构树 + spec/design 回查 + F6 补齐）
6. 对抗式审查 + postmortem 闭环 ✅（本报告 + 成对 postmortem）

## 坑（登记 devlogs 防复发）

- **F1（闭环验证盲区）**：真实冒烟只验"正向路径"（回收）没验"恢复路径"（重拉）——闭环验证先行原则在服务生命周期的落地盲区。分流：📖 真实冒烟判据必须含恢复路径
- **F5（pit 79 教训扩散）**：pit 79（killOrphans 模式误伤）教训应扩散到所有新加 ORPHAN_PATTERNS——审查纪律生效（agent-101 抓到）
