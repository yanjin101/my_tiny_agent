# pit91：brain-link hook 注入链路卡住——大脑 cu_act 下发后 7 分钟不被唤醒

> 创建日期: 2026-08-15 16:00
> 场景: plan 53 Step 16 端到端复测（大脑会话 139998f3）——大脑完成搭屏+定位文件+复盘三写点+结论 JSON，但**中途一次 cu_act 下发后 idle 7 分钟**（execution_status finished，updated_at 不更新），hook 注入未唤醒大脑；后被某机制唤醒继续跑完闭环。

## 现象

- 大脑会话 139998f3：`e2e_observe` 显示 `execution_status: finished`、`updated_at` 冻结（01:06:12 后 7 分钟无变化）
- 大脑最后一条输出 = `[AWAIT_CEREBELLUM] 已下发第 26 步：screen_hotkey（Ctrl+= 放大字号）`——下发后等 hook 注入"第 26 步完成"，注入 7 分钟没来
- 最终（01:14:29）大脑被唤醒输出复盘三写点 + 结论 JSON（闭环实际完成，唤醒延迟 7 分钟）

## 模块 / 输入 / 输出问题

- **模块**：`src/openhands-tools/brain-link.ts`（hook 检测 → injectBrainMessage 注入大脑）
- **输入**：cu_act 执行完成（screen_hotkey 结果）→ 应触发 hook 注入
- **输出问题**：注入延迟 7 分钟（应 <1s）——hook 检测/注入链路某环节阻塞

## 根因（未完全定位——候选）

1. **brain-link hook 完成信号检测**：hook 信号源 = brain-link 直调 screen-tools 的结果（Step 15 重构后不经小脑 WS 事件）——若 brain-link 对 screen-tools 的调用/结果处理阻塞（如 WS 断连无重连 pit89、或事件缓冲/长轮询 waiters 死锁），完成信号不触发
2. **injectBrainMessage busy 保护**：run=true 时查大脑 agent-server 实时状态——若 status 查询异常/重试逻辑卡住（500ms 重试 ≤10s 上限），注入延迟
3. **大脑会话自身**：execution_status finished 后 sendMessage run=true 应唤醒——若 ACP 会话侧延迟

## 修复方向（未实施——记录待办）

- 诊断：brain-link 日志（8125）+ brain-inject busy 保护日志 + 壳事件流时间线对照（第 26 步完成时间 vs 注入唤醒时间）
- 预防分流：根因定位后 → 🔒 可代码化（hook 注入加超时告警）→ check / 📖 brain-link agent.md 纪律

## 预防

- 📖 大脑工具修复 plan（感知小脑化/schema/Grep 违禁/前端重复——同一批大小脑链路问题）承接本坑的根因诊断
- 观测页 8124 用 browser-test CLI 可确定性观测大脑状态（新工具）

## 状态

- 未修复（复测中断，用户转向 browser-test CLI 任务）
