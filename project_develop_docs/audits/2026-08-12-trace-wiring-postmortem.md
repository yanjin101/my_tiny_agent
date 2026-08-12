# Postmortem：plan 32 trace 记录端接线

> 复盘日期: 2026-08-12
> 场景: plan 32（trace 记录端生产接线）实现 → 验收 → 对抗式审查 → 修复全流程复盘
> 关联: 审查报告 `audits/2026-08-12-trace-wiring-review.md`（成对）

## 过程回顾

1. **plan 三件套**：spec/design 先行更新（记录端 B/C 挂载设计），plan 32 待实施 → 用户批准 → 认领进行中
2. **委托 coder**（agent-109）：任务书含两任务（openhands-mcp goal 会话级 client + TraceRecorder 挂载；brain-dashboard 服务端 WS 落盘），首次实现完成
3. **主 agent 验收**：git diff 范围审查 + verify --strict 复跑全绿
4. **对抗式审查**（双面并行 agent-110/111）：发现 3 🔴 + 5 🟡 + 若干 💭
5. **修复**（resume agent-109）：全部 🔴/🟡 修复 + 10 个新测试，verify 全绿

## 报错/缺陷根因分析

### 根因 1：release 语义"由命令驱动"而非"由会话状态驱动"（🔴-A1/A2）

**表象**：acquire 无条件释放活会话；stop/finish/cleanup 用无条件 finally release。

**根因**：设计契约只写了"goal stop/cleanup/finish/自然完成释放"（结果语义），但实现时把"命令执行完"当成了"会话应释放"的触发条件，没有区分**命令成功**（会话真正转换状态）与**命令执行**（可能失败）。release 的触发应该由**会话状态机**决定（RUNNING→PAUSED/IDLE/FINISHED 才释放），不是命令是否被调用。

**教训**：生命周期管理（acquire/release）的触发条件必须绑定**状态转换**，不能绑定**命令执行**。命令是手段，状态才是事实。审查抓到这点的价值：这正是 e2e 才会暴露、单测难覆盖的（单测 mock 都成功，失败路径要专门补）。

### 根因 2：轮询循环的停止守卫只在入口（🔴-B1）

**表象**：stopped 只在 poll 入口检查，await fetch 期间 stop 后 poll 继续重建连接。

**根因**：异步循环的"停止"必须是**多点检查**——入口守卫只能防"还没开始"，防不了"await 中间被打断后继续执行"。任何 `async` 循环在 await 之后都要复查停止标志。

**教训**：异步循环停止守卫 = 入口 + 每个 await 之后（或 await 链完成后）。审查建议"finally 后单点守卫"正确（其后全同步段，事件循环无法插入 stop）。

### 根因 3：测试污染（http-server.test 未注入 tracesDir）

**表象**：既有 goal 测试未注入 tracesDir → recorder 真实落盘污染假 projectRoot `D:/proj/.mypi/`。

**根因**：测试注入不完整——recorder 的 dir 参数是新增的，测试 server 工厂没跟进注入。任何"新依赖可注入"都要同步到测试工厂默认值。

**教训**：给被测对象新增可注入依赖时，测试工厂必须同步注入（防真实副作用落到假路径）。

## 决策同步（用户拍板确认过的点，本次落地确认）

- 记录端 B/C 挂载设计（specs/trace.md + designs/trace.md 已登记）✅
- 方案 3：先补 trace 接线再重测 ✅
- 不新增服务：复用 http-server 8130 + brain-dashboard-server 8124 ✅

## 坑与预防分流

| 坑 | 预防（分流） | 去向 |
|----|-------------|------|
| release 由命令驱动而非状态驱动 | 🔒 难静态检查；📖 生命周期纪律——acquire/release 触发条件绑定状态转换（登记 agent.md 候选） | 📖 后续登记 |
| 异步循环停止守卫只在入口 | 📖 编码纪律——async 循环 await 后复查停止标志 | 📖 后续登记 |
| 测试工厂漏注入新增依赖 | 📖 测试纪律——新增可注入依赖同步测试工厂默认值 | 📖 后续登记 |

## 遗留（登记为已知边界）

- resume 双 run 根 → review 指标不同源（🟡-A3）：后续 plan 处理（stop 不释放仅 flush 或 review 聚合所有 run 根）
- http-server 重启 mid-goal 无 re-attach 路径：已知边界
- module-boundaries check 不覆盖 built-in-cli：后续评估扩展 checker
- POST /api/events 服务端路由保留向后兼容（主路径已服务端直连）：后续确认无消费方可下线
