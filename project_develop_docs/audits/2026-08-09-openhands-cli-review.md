# Review: 04-openhands-cli 对抗式审查报告（两轮）

> 时间：2026-08-08 ~ 2026-08-09
> 场景: 04-openhands-cli 实施完成后两轮后台对抗式审查（流程/文档 + 代码/spec 对照）的发现与处置落盘——SKILL「对抗式审查」要求"审查结论写入 03 式审查报告（audits/）"，本文件补齐 04 的独立审查报告（与 postmortem 成对，postmortem = 过程复盘，本文件 = 审查发现明细）

## 审查阵容

- **agent-6**（流程/文档，resume 自 03 实例）：plan ticket / 三件套规范 / README / AGENTS / git 边界 / check / 坑记录
- **agent-7**（代码/spec 对照，resume 自 03 实例）：spec 决策表 10 条逐条 / 成功标准 grep 验证 / 5 支柱 / scope creep

## 第一轮发现与处置

### agent-6（2🔴 + 5🟡 + 4💭）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | plan 04 未闭环（验收 7 条未勾 + 状态"进行中"） | 验收 8 条打勾 + 状态改"已完成" |
| 2 | 🔴 | 验收标准"if (cmd === 无命中"与 help 特判冲突 | 措辞改"仅命中 help 别名特判" |
| 3 | 🟡 | 04 全部变更未提交（预期） | 提交为验收收尾动作 |
| 4 | 🟡 | 缺 postmortem | 补 audits/2026-08-08-postmortem-openhands-cli.md |
| 5 | 🟡 | README 审查节占位残留；**误报**"openhandscli-reviewer 已建"（实际一字之差，只建了 openhandsclient） | README 回填；新建 openhandscli-reviewer + openhandscli-doc-reviewer（误报核实后不采纳） |
| 6 | 🟡 | AGENTS.md 移植节奏未同步（CLI 仍列"未移植"） | 同步（CLI 04 已移植） |
| 7 | 🟡 | plan Blocked by 格式冗余 | 去掉"——无——"残留 |
| 8 | 💭 | 验收措辞"tool-service 无命中"字面不成立（注释命中） | 改"无 import 命中" |

### agent-7（0🔴 + 4🟡 + 8💭）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🟡 | help 命令表缺 help 自身（14 vs spec 15） | buildHelpData append help 条目 + 测试断言 15 项 |
| 2 | 🟡 | cleanup 描述"DELETING+删会话"与 03 语义（IDLE）不符 | 改"清场（cancel + 关连接 + 状态重置 IDLE）" |
| 3 | 🟡 | 验收 grep 措辞 ×2 与实现不符 | plan + spec 措辞修正（help 豁免 / import 限定） |
| 4 | 🟡 | plan 未闭环 | 验收打勾 + 已完成 + postmortem |
| 5 | 💭 | max-iterations NaN 静默 | goal.ts 加校验 → ERR_OPENHANDS_CLI_INVALID_PARAMS + 测试 |
| 6 | 💭 | 测试缺口（parseArgs 边界等） | 补 3 边界测试（--flag 无值 / --json 无值 / NaN） |
| 7 | 💭 | 其余 6 项（CommandError 命名/shell 注入面/String() 转换/positionals 边缘/workflowRef 误导/双构建） | 落盘 postmortem 追踪 |

## 第二轮重审（验证处置落地 + 找新问题）

### agent-6：处置 8/8 全部真实落地，无阻塞

- 以文件 + git 实证逐条核对（含核实第一轮自身误报：164b340 确实只建了 openhandsclient-reviewer）
- 新发现：🟡-A 04 缺独立审查报告文件（SKILL 字面要求，本文件即补）；💭-B agent-profiles/SKILL.md 死链修正是 plan 外变更（单独 commit）；💭-C Blocked by 附加说明非标准（与 03 同款，保留）；💭-D 坑分流正确（postmortem + reviewer 已知坑）

### agent-7：处置 6/7 完全落地、1 项半落地，无新 🔴

- **半落地**：🟡A spec 成功标准未同步（处置只改了 plan，spec :126-127 旧措辞残留）——第一轮处置不彻底的实证
- **新实质问题**：🟡B help schema 全命令缺 required（goal action/objective、navigate event_id 实际必填但契约声明可选，scanner/Agent 可能缺参调用）
- 💭C design 声明不实未同步（"if (cmd === 全在注册表"）；💭D help 描述"命令 Schema → JSON"措辞异常；💭E NaN 校验空串边界（`--max-iterations ""` → 0）；💭F 测试缺口（OPENHANDS_BASE_URL 分支/位置参数混合）未登记

### 二轮补充处置（本报告落盘时）

| 项 | 处置 |
|----|------|
| 🟡A（agent-7）spec 未同步 | spec 成功标准 2 条同步 plan 措辞（help 豁免 / import 限定） |
| 🟡B help required | 全命令 params 补 required（navigate:["event_id"] / goal:["action"] / 其余 []）+ 测试断言 |
| 💭C design 声明 | design :153 同步（仅 help 别名特判在 runCli） |
| 💭D help 描述 | 改"显示命令表（help --json 契约）" |
| 💭E NaN 空串边界 | 落盘 postmortem 追踪（`Number("")=0` 边缘，后续修） |
| 💭F 测试缺口 | 登记 postmortem（BASE_URL 分支 / 位置参数混合测试后续补） |
| 🟡-A（agent-6）缺审查报告 | 本文件补齐（两轮明细） |

## 第三轮（新脑子 agent-8，2026-08-09 新增）

**机制实证**：前两轮 resume 实例（agent-6/7）均无 🔴；换**全新实例** agent-8（读 openhandscli-reviewer.md 注入知识、显式"当第一次见"）抓到 **2🔴**——resume 实例带"审过"预设漏掉的实质问题：

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | **help --json 被 `ok()` 包裹**（cli.ts:82）——spec 决策 #7 动机"scanner 直接消费"落空（scanner.ts 顶层 `JSON.parse as CLIHelpResponse` 无剥壳），scanner 拿到的 cli/base_dir/commands 全 undefined；测试按包裹断言（`d.data.version`）**固化了错误实现** | cli.ts help 特判直接输出顶层 CLIHelpResponse；测试改顶层断言 + 加 `"status" in d === false` |
| 2 | 🔴 | **WS 连接不关闭 → 进程挂起**：makeClient 每次 new transport 建 WS，命令结束不 close，main.ts 只 set exitCode → `OPENHANDS_BASE_URL` 生产接入首个命令即卡死（agent-8 本地 WS 服务器实证 keep-alive 阻止退出） | OpenHandsClient 加独立 `close()`（只关连接不改状态，区别于 cleanup）；runCli 命令路径 finally close |
| 3 | 🟡 | makeClient OPENHANDS_BASE_URL 分支零测试（恒注入 clientFactory） | 补测试（env 注入 + status 不连网断言） |
| 4 | 🟡 | parseArgs 混合输入顺序未固化（后出现覆盖） | 补测试固化 |
| 5 | 🟡 | Error.code 透传路径无测试（只测无 code 兜底） | 补测试（code="ERR_OPENHANDS_CLIENT_COMMAND" 透传） |
| 6 | 💭 | goal 未知 action 复用 UNKNOWN_CMD / max-iterations 空串→0 / e.code undefined 边界 / main.ts 无条件 mkdir / clientFactory 忽略 opts | 部分落盘 postmortem 追踪 |

**结论更新**：**新脑子审查证明必要**——resume 两轮 0🔴，new 一轮抓 2🔴（含测试固化错误实现的隐蔽问题）。修复后 verify 全绿（openhands-cli 22 用例）。

## 结论

- **三轮审查**：resume 两轮（agent-6/7）无 🔴 + 2🟡 契约问题；**new 第三轮（agent-8）抓 2🔴**——实证"每次 new"机制正确（用户 2026-08-09 拍板 + 实证）
- 修复后 04 状态：typecheck / test（22+全量回归）/ check（20 项 0 错误 0 警告）/ verify 全绿
- **提交清单**：04 三件套 + src/openhands-cli/ + package.json/run-all.ts/AGENTS.md + postmortem + 2 reviewer + 本审查报告 + agent-profiles/SKILL.md 死链修正（单独 commit）+ 三审修复（commands.ts close / cli.ts help 顶层 + 测试）
