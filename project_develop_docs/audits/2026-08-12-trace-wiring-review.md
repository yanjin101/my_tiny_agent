# 对抗式审查报告：plan 32 trace 记录端接线

> 创建日期: 2026-08-12 09:30
> 场景: plan 32（trace 记录端生产接线——openhands-mcp 挂 TraceRecorder + brain-dashboard 服务端原始事件落盘）对抗式审查
> 审查方式: 双面并行对抗式审查（openhands-mcp 面 agent-110 + brain-dashboard 面 agent-111）→ coder agent-109 修复 → 主 agent 复核
> 结论: 需修 → 已修复验证全绿

## 审查发现与处置

### 🔴 必须修（3 项，已全部修复）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🔴-A1 | goal-session.ts acquire | **acquire 先无条件释放既有会话**——重复 start/resume 会摧毁 RUNNING 活会话（recorder flush 中断 run、client close 断 WS），且断言失败无法恢复 | ✅ 改为有会话则复用；dispatch 对重复 start/resume 前置判断走 call 级兜底，不碰活会话 |
| 🔴-A2 | http-server.ts stop/finish/cleanup | **无条件 finally release()**——命令失败（如对 RUNNING 发 finish 断言必抛）也释放仍运行的 goal 会话，壳侧 loop 照跑 trace 丢失；与 start 的条件释放自相矛盾 | ✅ 三处统一为仅成功释放（失败留给自然完成兜底） |
| 🔴-B1 | brain-dashboard poll | **stop() 与 in-flight poll() 竞态**——close 发生在 poll await fetch 期间时，poll 完成后重建连接，新 WS 永不被关（undici handle 挂住进程） | ✅ `finally` 后加单点守卫 `if (stopped) return` + 回归测试 |

### 🟡 建议修（5 项，已同批修复）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🟡-A2 | goal-session.ts | 跨模块深路径 import TraceRecorder（违反门面纪律） | ✅ index.ts 门面导出 TraceRecorder + 类型，goal-session 改走门面 |
| 🟡-A4 | http-server.test.ts | finish 特判零测试；🔴 场景无回归防线 | ✅ 补 6 用例（重复 start 不毁活会话/finish 成败释放/start 失败释放/超时释放） |
| 🟡-B1 | app.js | **浏览器转发 + 服务端直连双写**同一事件（观测页开着时） | ✅ 移除 app.js forwardRawEvent（POST 路由保留向后兼容） |
| 🟡-B2 | brain-dashboard poll | 壳 200 但缺 items 数组 → 误断全部连接 | ✅ 非数组视为壳错误保留连接（与 :205/:210 语义统一） |
| 🟡-B3 | brain-dashboard onmessage | 落盘前无 JSON 校验（内嵌换行破坏 JSONL）+ trim 违背原样契约 | ✅ append 前 JSON.parse 校验（失败丢弃+log）+ 去 trim 保持原样 |

### 💭 待确认（登记不阻塞）

- **resume 双 run 根指标错配**（🟡-A3）：stop 释放 → resume 重建 recorder → 同一 traceId 两条 run 根，review 只取第一个 → totalMs/stepCount 不同源。方案：①stop 不释放仅 flush ②review 按 traceId 聚合所有 run 根——登记为已知边界，后续 plan 处理
- **自然完成双释放信号**（💭-1）：✅ 已顺带修复（goal-session 加监听 `engine.state_update status=finished` 第二信号，覆盖非 RUNNING 状态原始透传）
- 30s 超时竞态（goal start 超时后 handler 未取消）：已加注释标注
- abort/pause/interrupt 未列入释放路径（goal 会话期间禁用 call 级生命周期命令）：登记设计已知边界
- http-server 重启 mid-goal 无 re-attach 路径：登记设计已知边界
- module-boundaries check 只扫 src/，built-in-cli 不覆盖（"红线"实际靠自觉）：登记，后续评估扩展 checker
- SHELL_WS_API_KEY 未登记 env 清单：登记

## 合规确认（做得对的）

- ✅ 双 release 幂等（release 首行同步 `session = null`，自然完成与 stop/cleanup 并发双调安全）
- ✅ recorder 先于 goalStart 创建（goalStart `state.update` 先于 `emitEngine(RUNNING)`，session_id 就绪）——traceId 真实非 anonymous
- ✅ CLI 模式行为不变（cli.ts 只加 export；dispatch 特判仅 HTTP 长驻模式）
- ✅ stop/cleanup 无 goal 会话 → call 级兜底（04 三审 🔴-2 保 WS 不挂进程）
- ✅ module-boundaries 实际零 src import（brain-dashboard 用 Node 24 全局 WebSocket）

## 验证

- 新增测试 10 个（http-server 6 + service 4），修复后 http-server 19 passed / service 36 passed / openhands-mcp 22 passed
- `npm run verify --strict` exit=0（25 项 check 0 错误，10 warning 为存量 baseline 未新增）
- 测试污染修复：http-server.test 默认注入临时 tracesDir（原 goal 测试未注入导致 recorder 落盘污染假 projectRoot）
