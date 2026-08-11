# 审查报告：2026-08-11 plan 28（brain-dashboard 重定位）对抗式审查

> 创建日期: 2026-08-11 10:34
> 场景: plan 28（观测页重建 + service manager 静态托管）实现后的对抗式审查（Review 阶段，只读 explore agent-98）——审查对象 = coder agent-97 的实现（src/openhands-client/brain-dashboard/ + built-in-cli/service/brain-dashboard-server.ts + service-manager.ts + service.test.ts）。

## 审查结论

**代码质量过关**（安全边界/错误处理/测试覆盖高于平均），但**收尾文档三处缺失/矛盾直接踩中验收标准 5**，且 check 程序对这些是盲区（README 注册表内容、AGENTS.md 结构树登记、spec 与实现措辞一致性均无静态检查项）——"过了 check 但实际违规"典型案例。

## 分级问题 + 处置

### 🔴 必须修（3 项，全部处置）

| # | 问题 | 处置 |
|---|------|------|
| 1 | service README 未同步 brain-dashboard（注册表/intro/示例/孤儿/环境变量/实现文件） | ✅ 主 agent 补齐（README 六处） |
| 2 | AGENTS.md 结构树未补（openhands-client brain-dashboard 资产 + service 8124） | ✅ 主 agent 补齐（两处） |
| 3 | spec/design"复用 openhands-client 调壳" vs 实现薄转发壳 REST（矛盾） | ✅ 措辞改为"薄转发壳 REST（module-boundaries 下不 import openhands-client）"（spec §4.2 + design §2/§3/§6） |

### 🟡 应修（7 项，处置 6 项 + 1 项登记待办）

| # | 问题 | 处置 |
|---|------|------|
| 4 | app.js 每 30s 无条件重连，实时流周期性断线 | ✅ connect() 改为"会话变化或 WS 非 OPEN 才重建"（天然断线重连） |
| 5 | 手动会话选择被 30s tick 静默覆盖 | ✅ userOverride 标记（brain/cb），手动选择后保留原值 |
| 6 | 壳地址输入框 title 声称"REST 可改"实际只改 WS | ✅ title 改为"WS 直连可改，REST 走同源 8124" |
| 7 | shellFetch 无超时（壳挂起 → 转发永久挂起泄漏连接） | ✅ 加 `AbortSignal.timeout(10s)` → 502 结构化错误 |
| 8 | 阶段 badge 无取证源（壳 ConversationState 无 stage 字段，大概率常驻"-"） | ⏳ 登记待办（stage 是消费层概念，需从阶段汇报 JSON 提取——本 plan 不阻塞，记录 spec §5 待办） |
| 9 | app.js 功能文件出现开发过程性时间戳（no-process-timestamp 警告） | ✅ 删注释日期 |
| 10 | 会话 id 双重编码（含 % 的 id：%2F→%252F） | ✅ decodeURIComponent 后再 encode |

### 💭 建议（暂缓/顺带）

- 符号链接注释与行为不符（statSync 跟随 symlink）——风险低，暂缓
- localStorage 静默覆盖 env 注入——可接受为"配置覆盖"，暂缓
- uncaughtException 只打日志不退出——低风险，暂缓
- service.test 缺 XSS/穿越回归用例——防护实现完备，后续补
- `--port abc` → listen(NaN) 抛错——service manager 恒传合法值，暂缓
- README"上溯 3 级"与代码"上溯 2 级"不符（存量）——✅ 顺带修正
- 会话分类靠标题关键词可能误判——有手动选择器兜底，可接受

## plan 28 验收标准核对（审查时点）

1. 观测页资产存在 ✅（三文件 + 选择器/双面板/时间戳/结论大字）
2. serviceDefs 8124 + start 后 html 200 ✅（真实闭环实测）
3. /api/sessions + /api/sessions/{id}/events + 壳不可达结构化错误 ✅（单测 + curl）
4. 测试绿 ✅（service 13/13 + check 25/25 + typecheck）
5. 文档一致 ❌（🔴-1/2/3，已处置）→ 处置后复跑 check/verify
6. 对抗式审查 + postmortem ⚠️（本报告 = 审查；postmortem 见成对文件）

## 坑（本次新增观察，登记 devlogs 防复发）

- **坑 N（check 盲区）**：README 服务注册表/AGENTS.md 结构树登记/spec-实现措辞一致性无静态检查项——新增 service 定义后主 agent 必须主动同步文档三处（注册表/结构树/spec-design 措辞）。预防分流：📖 workflow（develop-workflow ⑤ git diff 验收检查——主 agent 验收时 diff 漏文档 → 补齐）。
