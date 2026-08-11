# Postmortem: 2026-08-11 plan 29（agent-server 空闲回收 watchdog）

> 创建日期: 2026-08-11 20:37
> 场景: plan 29 完成后的阶段性复盘——过程合规、审查报错根因、决策同步、坑预防分流。审查报告见成对文件 `audits/2026-08-11-service-idle-recycle-review.md`。

## 过程合规

- 流程：取证（explore agent-99，openhands-sdk /server_info idle_time）→ spec 决策登记（用户拍板三选）→ design（watchdog 章节）→ plan 29 → 实例化 workflow → 委托 coder（agent-100）→ 主 agent 验收（verify + 真实冒烟 5s 阈值完整回收）→ 对抗式审查（agent-101，🔴1 + 🟡5）→ 处置（委托 agent-102）→ 复验（typecheck 修复 + 增量补拉真实冒烟）→ postmortem
- 本次流程合规（plan 28 教训吸收：实例化 workflow 先做、plan 批准后认领、委托 + 验收 + 对抗式审查全走）

## 审查报错根因（F1-F6）

| 问题 | 根因 | 处置 |
|------|------|------|
| 🔴 F1 回收后"下次 start 重拉"不可达 | watchdog 移除 agent-server 条目后其他服务存活 → serviceStart 防重（任一存活 → ERR_SERVICE_RUNNING）阻断增量恢复——设计承诺与防重逻辑冲突，**真实冒烟只验证了"回收"没验证"恢复"** | serviceStart 三态判定：全活 → RUNNING（防重保留）/ 部分活 → **增量补拉**（存活跳过 + 缺失补拉）/ 全死 → stale 清理全量 |
| 🟡 F2 taskkill 失败 ≠ 进程已死 | catch 吞所有失败统一移除条目（进程活着 → 脱离管理） | Get-Process 确认：活 → 保条目重试；死 → 移除 |
| 🟡 F3 fetch 无超时 | 壳挂起 → tick 永不返回 → 轮询停摆（其他 readyCheck 都有超时，唯独 watchdog 没有——与 pit 79 的 F 类教训同源：**遗漏一致性检查**） | AbortSignal.timeout(5s) |
| 🟡 F4 env 未校验 | 空串 → 阈值 0（立即回收误杀）；NaN → 永不回收（静默失效） | parsePositiveNumber 校验回退默认 |
| 🟡 F5 ORPHAN_PATTERNS 裸词 | `idle-watchdog` 宽泛词（pit 79 教训"模式必须精确"未内化到新代码） | 精确化 `idle-watchdog\.ts` + 手动枚举验证 |
| 🟡 F6 IDLE_WATCHDOG_INTERVAL_MS 未登记 | 实现支持但文档漏登记（测试注入面） | README env 表补齐 |

## 决策同步（已持久化）

- 用户拍板（2026-08-11）：watchdog 常驻 + 仅回收 agent-server + 默认 10min 阈值——spec 决策表 + design watchdog 章节 + plan 29
- 取证结论（agent-99）：`/server_info` idle_time 字段齐 + 轮询不刷新空闲钟 + 官方 runtime-api 外部回收模式——SDK 零改动

## 坑预防分流

- **F1（闭环验证教训）**：真实冒烟不能只验"正向路径"（回收），必须验**完整闭环**（回收 → 恢复）——本坑 = "闭环验证先行"原则在服务生命周期场景的落地盲区。分流：📖 真实冒烟判据必须含恢复路径（plan 29 验收已补增量补拉判据）
- **F3/F5（pit 79 教训扩散）**：pit 79（killOrphans 模式误伤）教训应扩散到**所有新加 ORPHAN_PATTERNS / 轮询代码**——审查纪律已生效（agent-101 抓到 F5）。分流：📖 审查专家已按 pit 79 纪律检查（本次生效）
- **F4（env 校验通用纪律）**：所有 env 数值解析必须校验回退（防空串/NaN 静默失效）——📖 记入 service 模块开发纪律候选

## 遗留/待办

- 💭 F7（watchdog 自身 pid 条目残留——回收退出后自删条目）；F8（壳不可达永续轮询——连续 N 次确认死 → 清理）；F9（pid 文件非原子写）——低危，暂缓
- idle-watchdog 增量补拉后新 watchdog 的阈值：增量 start 未传 SERVICE_IDLE_TIMEOUT_SECONDS 时用默认 600（真实冒烟用 5s 是测试值）
