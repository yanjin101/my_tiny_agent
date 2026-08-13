# agent-gateway（plan 42）对抗式审查报告

> 创建日期: 2026-08-14 00:20
> 场景: plan 42 agent-gateway 实现完成后的对抗式审查（开发流程强制——独立视角复核本次开发过程，主 agent 有认知盲区）。审查 agent-153（explore 只读，以文件系统 + git 为证据）。

## 审查方法

- 审查 agent-153 对照 spec 决策表 / reviewer 9 条清单 / 已知坑逐条核验
- 读了全部 17 个模块文件 + 5 份相关文档
- 实际运行：`npm run check -- --strict`（25/25 通过）、`npx tsc --noEmit`（通过）、`run-all --only agent-gateway`（23 测试全过）、`bin.js help --json` / `list`、一次真实端到端委派（含超时 kill 路径）

## 结论

**无 🔴 阻塞级违规；3 个 🟡；10 个 💭**。核心链路（kimi 参数顺序、SIGKILL 兜底顺序、CLI 契约、零转换）经代码 + 测试 + 真实运行三重验证均正确。

## 🔴 阻塞违规

无。

## 🟡 建议违规 + 处置

| # | 违规 | 处置 |
|---|------|------|
| 1 | devlog.md 未决项未销账（plan 42 Step 2-5 已实现仍列未决）；缺实现/冒烟里程碑；SIGKILL 兜底坑未录 | ✅ 已修（主 agent 2026-08-14）：devlog 销账 + 补里程碑 + 补 4 条坑记录 |
| 2 | 文档声称"模块边界 check 强制"但 moduleBoundaries.rules 未登记 agent-gateway——check 通过是"无规则适用"的空过 | ✅ 已修（主 agent 2026-08-14）：check.config.json 加 `from: agent-gateway, to: openhands-client\|openhands-mcp\|...` 规则 |
| 3 | run 错误路径丢失 sessionDir/output，失败会话不可定位（spec 结论契约含 sessionDir，但 commands/run.ts 错误分支只返回 err(code,message)） | ✅ 已修（委托 coder 2026-08-14）：err() 加第 3 参 extra + cli.ts runCli 透传 + run.ts 失败分支带 sessionDir/output；24 测试全绿 + 真实冒烟验证超时路径错误响应带 sessionDir |

## 💭 小问题 + 处置

| # | 问题 | 处置 |
|---|------|------|
| 1 | tmp 临时 agent 文件不清理（每次运行累积） | ✅ 已修（委托 coder）：finish 统一删 + close 补删兜底；历史遗留已手动清理 |
| 2 | close 处理器 timedOut 分支是死代码（超时时 mainTimer 已先 finish）——无害但误导 | 📖 追踪（代码注释已说明；保留为防御性分支） |
| 3 | 序列化做格式归一（逗号字符串 tools → YAML 列表），与 reviewer 清单"原样透传"字面不符——语义无损（kimi 两种都收，真实运行验证） | 📖 追踪（reviewer 清单措辞待下次修正） |
| 4 | provider.listCapabilities() 无人调用（list 命令直连 capability-loader）——虚接，将来换后端时 list 仍 md 扫描 | 📖 追踪（接口语义 = 声明扫描，与后端无关，虚接可接受） |
| 5 | 测试用 Promise.all 并发而非 reviewer 要求的 {name, fn} + for await 串行——当前状态隔离无碍 | 📖 追踪（共享状态时踩，未来新测试注意） |
| 6 | 兜底码 ERR_GATEWAY 未在任何文档登记 | 📖 追踪（enum-doc-coverage 只覆盖设计表内 5 码；兜底码是内部防御） |
| 7 | bin.js shell:true 不转义 shell 元字符（任务书含 & \| > % 时 cmd.exe 解析错乱）——从 openhands-mcp/bin.js 继承的项目既有模式 | 📖 追踪（非本模块新增缺陷，全局模式） |
| 8 | 每次委派产生 kimi 全局 session（stderr 含 "To resume this session"）——kimi 自身行为，全局侧累积 | 📖 追踪（未来关注） |
| 9 | instance_workflow 待确认项未更新（模块名/声明格式均已拍板） | ✅ 已修（主 agent 2026-08-14）：待确认项全销账 |
| 10 | 测试文件硬编码 D:/work、D:/proj——被 no-user-path 检查器"跳过测试文件"设计豁免，非违规 | 📖 无动作 |

## 合规确认（做得对的）

- 零转换：无自建声明层/生成器；声明 = kimi Agent 文件超集，真实 kimi 0.34.0 冒烟证明 serialize 重建的临时文件被直接接受
- kimi 参数顺序：`--agent-file` 在 `-p` 前（kimi-provider.ts:82）；无 `--cwd` 参数，cwd 走 spawn 选项
- 错误分类全对：ENOENT→KIMI_UNAVAILABLE / 超时→TIMEOUT（先 finish 再 arm SIGKILL 兜底）/ 非 0→DELEGATION_FAILED / capability 缺失→UNKNOWN_CAPABILITY
- CLI 契约：help --json 顶层 CLIHelpResponse；注册表分发无 if 链；--json 键输入 + 位置参数兜底均有测试
- fail-loud + 路径穿越防护：缺字段抛错（list 也抛）、capability 名白名单 `[a-z0-9-]` 拒绝穿越
- Out of Scope 遵守：无 agent-core provider、无 workflow 重构、无监督机制
- plan 状态正确：plan 42 保持"进行中"（验收/审查/postmortem 未完未提前标已完成）

## 审查建议落地自证

- 修复后 `npm run verify` 全绿（25/25 check + 53 组测试 + 解耦/存储断言）——见 plan 42 验收记录
- 真实冒烟：超时路径错误响应 `{"status":"error","code":"ERR_GATEWAY_TIMEOUT","message":"委派超时（>1ms）: coder","sessionDir":"...","output":""}`，sessionDir 下 result.json/stdout.txt/stderr.txt 全部落盘
