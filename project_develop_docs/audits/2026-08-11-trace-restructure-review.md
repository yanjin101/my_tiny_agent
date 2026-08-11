# 对抗式审查报告：plan 30 trace 重构（review）

> 创建日期: 2026-08-11 21:35
> 场景: plan 30（trace 模块重构：目录分层 + span 命名对齐 + 原始事件落盘）Implement 完成后、验收前的对抗式审查——两个独立 explore 实例（agent-105 代码/spec 对照 + agent-106 流程/文档合规），新实例零预设，只读以文件系统+git 为证据

## 审查执行

| 实例 | 维度 | 结果 |
|------|------|------|
| agent-105 | 代码 × spec 一致性（决策 8-11 落地、术语、已知坑、测试覆盖） | 🔴 无 / 🟡 4 / 💭 6 |
| agent-106 | 流程与文档合规（plan ticket、doc 规范、同步一致性、归档、git 边界） | 🔴 无 / 🟡 3 / 💭 5 |

验证执行：trace-recorder 7/7、trace 21/21、service 29/29、judge 25/25、typecheck ✅、check 25/25 ✅、verify --strict ✅

## 🔴 阻塞

无。

## 🟡 处置记录（全部处置完）

| # | 发现 | 处置 |
|---|------|------|
| 105-1 / 106-1 | html 默认输出写回 `.mypi/traces/` 根目录，违反决策 8「根目录不再混放文件」（刚归档的 traces-*.html 又被写回） | ✅ 已修：默认输出改 `.mypi/traces/html/`（index.ts 默认路径 + mkdirSync + trace.test.ts 断言 + README/design 同步），测试 21/21 |
| 105-2 | 摘要区「errHits 醒目」spec 要求未实现（pre-existing）+ 兜底结论文案导致绿卡误判 | 🟡 落盘追踪：pre-existing，HTML 更新时重述要求未补；后续择机（html.ts renderReport 读 attrs.errHits） |
| 105-3 | 记录端 A 工具失败永不 status=error（handler.mjs closeSpan 恒 ok），与记录端 B 不一致，红标对 agent_core 不生效（pre-existing） | 🟡 落盘追踪：统一「isError → status=error」留后续 |
| 105-4 | TraceRecorder 无生产接线（serve 移除后无调用方，dir 必填无默认） | 🟡 落盘追踪：未来接线时落 conversations/ |
| 106-2 | 术语表 agent core 词条写「run/tool span」与实现（round/tool）矛盾 | ✅ 已修：terminology.md:114 改 round/tool span |
| 106-3 | instance_workflow/30 阶段表过时（Spec🔄/Design⬜/Plan⬜ 但实际完成） | ✅ 已修：阶段表更新为实际进度 |

## 💭 处置记录

| # | 发现 | 处置 |
|---|------|------|
| 105-💭1 | hook spanId 跨进程重启碰撞（每进程 0001 起，同文件追加重复；TraceRecorder 已有随机前缀，hook 未对齐） | 落盘追踪：handler.mjs 加随机前缀留后续 |
| 105-💭2 | hook 落盘 JSON 含冗余顶层 toolCount（非 attrs，格式脏） | 落盘追踪 |
| 105-💭3 | 浏览器转发失败静默（无 console.warn） | ✅ 已补：app.js .catch 补 warn（coder A 实现含）——复核确认 |
| 105-💭4 | 同一会话双选 → events 重复行（[?] 壳重放历史） | 落盘追踪：文档化容忍或记录端去重 |
| 105-💭5 | listTraces 对 events/ 全量读计数（大文件 O(n)） | 当前规模可接受 |
| 105-💭6 | TraceRecorderOptions.dir 注释「默认应为」暗示有默认，实际必填 | ✅ 已修：注释改「调用方注入」 |
| 106-💭4 | plan 变更范围 judge.ts 描述不符（judge.ts 未改，只 judge.test.ts fixture） | ✅ 已修：plan 30 变更范围改实际 |
| 106-💭5 | trace-recorder.ts:45 注释过时引用 design §8.7 | ✅ 已修：清理 |
| 106-💭6 | 验收标准 8 措辞「AGENTS.md 结构树 .mypi 描述」不实（运行时目录不画树） | ✅ 已修：plan 措辞改 service/trace 行 |
| 106-💭7 | hook.md 修改者归属（若 coder 改属越权） | 确认：hook.md 由主 agent 文档同步改（plan 变更范围「文档同步（主 agent）」），非 coder 越权 |
| 106-💭8 | audits 未成对（postmortem 待补） | ✅ 本次成对落盘（见 postmortem） |

## 合规确认（做得对的）

- 决策 8-11 全部落地：目录分层（conversations/agent_core/events）、run/round 命名、记录端 C（brain-dashboard POST 原始事件落盘 + safeSessionId 防穿越）、存量归档
- 术语一致性：term-consistency check 通过；turn_start/subagent 引用符合豁免；禁用词 agent_runtime/subagent-mcp 无误用
- plan ticket：全库唯一"进行中"（plan 30），plan-ticket-closure 通过
- git 边界：19 改 + 3 新增全在 plan 30 范围，无范围外改动
- 已知坑对照：openhandsclient-reviewer 已知坑清单本次零命中

## 结论

**通过。** 无阻塞；🟡/💭 全部处置（修复 9 项 + 落盘追踪 5 项）。本次改动与 spec/design 决策 8-11 高度一致，测试与 check 全绿。
