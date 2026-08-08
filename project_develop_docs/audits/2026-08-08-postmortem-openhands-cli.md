# Postmortem: OpenHands 控制面 CLI（04-openhands-cli）

> 时间：2026-08-08
> 场景: 记录 04-openhands-cli（openhands-client 首个消费方：15 命令控制面 CLI，CLI Harness 标准，注册表分发）实施后的自检结果与教训
> 工作流：develop-workflow（spec → design → plan → implement → review → verify + 两 agent 对抗式审查）

## 做了什么

- **模块**：`src/openhands-cli/`（types/output/registry/cli/main/bin.js + commands/{lifecycle,judgment,goal,help} + 测试 19 用例 + README）
- **命令面**：15 命令（help/run/resume/pause/interrupt/status/abort/confirm/finish/fork/navigate/goal/list/result/cleanup）
- **关键设计**：命令分发改注册表（开闭原则）+ `--flag`/`--json` 双输入 + help 契约对齐 cli-harness scanner（base_dir + params 无 `--` 键）+ 单会话 + 默认 `.mypi/openhands`
- **裁剪**：spawn/tool-service/mcp-config/readWorkflowVersion 完全裁剪（依赖未移植外设，用户拍板）
- **文档**：spec 决策表 10 条 + design（3 mermaid 图）+ plan 04 + 模块 README + postmortem（本文件）
- **审查专家**：新建 `openhandscli-reviewer` / `openhandscli-doc-reviewer`（.agents/agents/，workflow 要求新模块建 reviewer）

## 自检结果

| 检查项 | 结果 |
|--------|------|
| 文档三件套（spec/design/plan） | ✅ 落盘 + 时序合规；spec 审查发现缺陷后补 4 条决策（help 契约/位置参数/多会话/状态目录） |
| typecheck / test / check / verify | ✅ 全绿（openhands-cli 19 用例 + 全量回归；check 20 项 0 错误 0 警告） |
| plan ticket 闭环 | ✅ 认领（pit57 教训落地）→ 验收打勾 → 已完成 |
| 对抗式审查（agent-6 流程/文档，resume 03） | ✅ 2🔴 + 5🟡 + 4💭 处置（含 1 条误报不采纳） |
| 对抗式审查（agent-7 代码/spec，resume 03） | ✅ 0🔴 + 4🟡 + 8💭 处置（🟡1/2 help 契约准确性必修） |
| git 提交 | ✅ 归档 c14db9a + 04 实施（待提交） |

## 发现的问题

1. **help 契约 spec 缺陷（spec 审查自发现）**：参考源 help 的 params 键带 `--` 前缀 + 无 base_dir，与本项目 cli-harness scanner 契约（`CLIHelpResponse.base_dir` 必填 + JSON Schema 键无 `--`）不兼容——**移植外设前先对照项目契约**（scanner/README），不能照抄参考源形态。已登记 spec 决策表 #7。
2. **无值 flag 误判 "true"**（自主 code-review 发现）：parseArgs 无值 flag → "true"，导致 `navigate --event_id`（缺值）绕过错误检查。修复：无值 flag → undefined（本项目命令参数均需值，无 boolean flag）。
3. **status 命令漏写**（测试捕获）：lifecycle 6 + judgment 4 + goal 3 = 13，缺 status（15 命令断言失败暴露）。修复：补 status。
4. **help 命令表缺 help 自身**（agent-7 🟡1）：help 特判不入注册表 → 命令表 14 项 vs spec"15 命令"矛盾。修复：buildHelpData append help 条目。
5. **cleanup 描述与 03 语义不符**（agent-7 🟡2）：help 契约写"DELETING + 删会话"，03 实际语义 = "cancel + 关连接 + IDLE"。修复：描述改正——help 是 scanner/大脑消费的契约，描述错误误导调用方。
6. **验收标准与实现字面不符**（agent-6 🔴2）：plan 验收"grep if (cmd === 无命中"但 help 别名特判必然命中（design 明示 runCli 特判）——验收措辞未同步设计。修复：验收措辞加"help 别名特判豁免"。
7. **agent-6 误报**：声称 `openhandscli-reviewer.md` 已建（164b340），实际只建了 `openhandsclient-reviewer`（一字之差幻觉）——对抗式审查子 agent 也会幻觉，**审查结论需核对工作区**（本 postmortem 处置时核实并修正，README 占位准确未误改）。
8. **💭 落盘项**（不阻塞）：CommandError 命名混淆（03 `ERR_OPENHANDS_CLI_COMMAND` 应为 CLIENT，04 透传共享前缀）、bin.js shell 注入面（与 mytiny 同款，全局评估）、`--json` 非字符串值 String() 静默转换、positionals[0].startsWith("--") 边缘误判、makeClient 恒传 workflowRef:null 误导、buildRegistry 构建两次（微性能）。
9. **二轮重审补充（2026-08-09，agent-7）**：spec 成功标准未同步 plan 措辞（处置半落地，已修）；help schema 全命令缺 required（goal/navigate 实际必填但契约声明可选，scanner 可能缺参调用——已补 required + 测试断言）；design "if (cmd === 全在注册表"声明不实（已同步）。
10. **二轮重审落盘项**（不阻塞）：`--max-iterations ""` 空串 → `Number("")=0` 通过 NaN 校验（应限定正整数，后续修）；测试缺口未登记（OPENHANDS_BASE_URL → OpenHandsTransport 分支测试、位置参数与 --flag 混合顺序测试——后续补）。
11. **三审（新脑子 agent-8，2026-08-09）——resume 两轮漏掉的 2 个 🔴**（实证"每次 new"机制）：① help --json 被 `ok()` 包裹，scanner 顶层解析拿不到 cli/base_dir/commands（测试按包裹断言固化了错误实现）——已修：help 特判顶层输出 + 测试改顶层断言；② makeClient 每次 new transport 建 WS 连接，命令结束不 close，`OPENHANDS_BASE_URL` 生产接入进程挂起（agent-8 实测 WS keep-alive 阻止退出）——已修：OpenHandsClient 加独立 `close()`（只关连接不改状态）+ runCli finally close。教训：**resume 实例带"审过"预设会漏检；重审/每轮审查用 new 实例（读 reviewer 注入知识）**——已固化进 develop-workflow skill（2026-08-09 拍板）。

## 改进措施

1. **移植外设先对照项目契约**：参考源（旧 mypi）形态 ≠ 本项目契约（cli-harness scanner/check 规范），help 契约这类消费面先查本项目 scanner/types，不照抄。
2. **验收标准与 design 同步**：plan 验收措辞要实现可验证且与设计一致（help 特判豁免、import 限定 grep），否则无法打勾闭环。
3. **help 契约准确性 = 可观测面契约**：help --json 是 scanner/大脑直接消费的接口，命令描述/命令表必须与实现语义一致（cleanup 描述、15 命令计数）。
4. **对抗式审查结论需核对工作区**：子 agent 也会幻觉（agent-6 把 openhandsclient 看成 openhandscli）——审查发现处置时以文件系统为证，不信报告文字。
5. **两 agent 分工审查成效**：agent-6 抓流程（验收闭环/措辞）、agent-7 抓代码契约（help 表/cleanup 描述）——分工互补，03 验证延续。
