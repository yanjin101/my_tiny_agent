# 对抗式审查报告：plan 36 死代码处置

> 创建日期: 2026-08-12 16:40
> 场景: plan 36（死代码归档处置）执行后的对抗式审查——归档完整性/残留引用/文档失真/越界/流程合规
> 审查方式: openhandstools-doc-reviewer agent-122（对抗式，只读）→ 主 agent 处置 2 🟡 + 1 💭 → 回归
> 结论: **通过**（无 🔴；2 🟡 + 1 💭 全处置）

## 审查发现与处置

### 🔴 阻断

无。

### 🟡 建议（2 项，已全部处置）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🟡-1 | `specs/modules/subagent-runtime.md` + `designs/subagent-runtime.md` | 以活契约姿态残留（spec 自述"这是三层结构的第三层（执行层）"）——模块 spec/design 是 new agent 首要读取源，恰是会诱发重建的 md | ✅ 两文件头部补「⚠️ 已归档（plan 36）」横幅（指向 archive/2026-08-12-dead-code/ + "勿按本文档重建"） |
| 🟡-2 | `specs/helpers.md` + `designs/helpers.md` | getProjectRoot 仍当活 API，且含审查定性为"不实"的使用方声明（memory-append） | ✅ spec 接口/使用方行删线标注已归档 + 删不实使用方行；design 文件树标注已归档 |

### 💭 小问题（已处置）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 💭-1 | `develop-workflow/SKILL.md:41` | 本轮新增 "2026-08-12" 触发 no-process-timestamp | ✅ 改述"已归档，plan 36"（去日期） |

### 💭 登记不阻塞（未处置）

- `coderead/architecture/birdview.md`：归档前分析快照（白名单目录，历史快照可接受）
- `openhands-client/README.md:25-26`：模块树仍列 approval/guardrail（已逐项标 ⚠️ 已归档，历史记录式列举可接受）
- `research/2026-08-10-2210-*.md`：research 日期快照不逐条改（其"缺接线"结论与归档后事实自洽）

## 合规确认（做得对的）

- ✅ 归档完整性：13 文件全部就位，与 HEAD blob 逐字节一致，无多余文件；src/ 对应目录已清空
- ✅ 零残留引用：6 个已归档符号在 src/ + built-in-cli/ 零生产 import（grep 验证）
- ✅ 越界检查：acp-hook.ts / tool-state-tracker.ts / 两个 http-mcp.ts / 业务接线（src/index.ts/agent.ts/tools/index.ts）零改动
- ✅ 文档标注（声明范围 7 处）全部到位且措辞准确
- ✅ ticket 机制：plan 36 "进行中" + 验收未勾（收尾中）合法；无 >1 进行中
- ✅ baseline 治理：仅 noProcessTimestamp 加 "archive/20"（归档路径豁免，合理配置非 baseline 膨胀）
- ✅ 保留标注类：computer-use.ts / mcp-call.ts 头注释与审查报告一致
- ✅ 验证全绿：npm test 0 失败 / npm run check 0 error / verify --strict 全绿

## 验证

- 处置后 `npm run verify --strict` exit=0（25 项 check 0 error，warning 11 存量）
