# workflow 模块（plan 43）对抗式审查报告

> 创建日期: 2026-08-14 01:20
> 场景: plan 43 workflow 编排层实现完成后的对抗式审查（开发流程强制——独立视角复核本次开发过程）。审查 agent-156（explore 只读，以文件系统 + git 为证据）。

## 审查方法

- 审查 agent-156 对照 spec 决策表 / reviewer 10 条清单 / 已知坑逐条核验
- 实际运行：`npm run check -- --strict`（25/25）、typecheck（通过）、workflow 测试 34（通过）、`help --json` 契约、`list`（develop 5 步）、模块边界 grep

## 结论

**1 个 🔴 阻塞违规；2 个 🟡；6 个 💭**。spec 决策表 7 项全部落代码（新建 src/workflow/ / 声明式步骤 / 确定性+judge 判据 / workflow CLI / 纯编排 / dsh 蓝本 / goal 边界）；模块边界零 import 违规；已知坑全避开。

## 🔴 阻塞违规 + 处置

### judge 判据端到端裁决语义断链——子 agent 的裁决 JSON 是死信
- **证据**：`judge-engine.ts:134` 只解析外层 CLI 契约 `data.ok`；`data.ok` 来源 = `kimi-provider.ts:191-197` = kimi 子进程退出码 0，子 agent stdout 裁决 JSON 从不二次解析。裁决"不达标"但退出 0 → 误报 pass。测试未覆盖此路径
- **处置** ✅ 已修（委托 coder agent-157）：judge 分支对 `data.output` 二次 `JSON.parse` 提取 `{ok, reason}`（ok=true → pass；ok=false → fail；空/非 JSON → fatal 穿透）；`parseJudgeVerdict()` 容忍 ```json 围栏夹带；新增 3 测试用例（裁决不达标退出 0 → fail / 达标 → pass / 非 JSON → 穿透）+ CLI 端到端用例

## 🟡 建议违规 + 处置

| # | 违规 | 处置 |
|---|------|------|
| 1 | `ERR_WORKFLOW_JUDGE_FAILED` 错误码空置——判据异常落兜底 `ERR_WORKFLOW`，run.ts 注释失实 | ✅ 已修：executor 对 `evaluate()` 包 `withCode(JUDGE_FAILED)`；测试断言改为该码 |
| 2 | develop.md orient file 判据恒真——`existsSync` 对目录也 true，验证不了产物 | ✅ 已修：file 判据 `statSync().isFile()`（目录不算 pass）；develop.md orient 判据改为真实产物文件路径（`workflow-orchestration.md`，声明不支持 `{slug}` 变量——devlog 登记局限） |

## 💭 小问题 + 处置

| # | 问题 | 处置 |
|---|------|------|
| 1 | spec 措辞矛盾：Out of Scope 说"不做整体超时"，接口定义有 --timeout-ms，executor 实现了整体超时 | 📖 追踪（语义 = 不做 goal 式长跑超时管理，CLI 提供有界执行 timeout-ms 兜底——后续 spec 澄清） |
| 2 | 实例文档"每步委派 coder/explore"过时（实际只 coder） | ✅ 已修（instance_workflow 待确认项已更新 capability 复用 coder） |
| 3 | run 错误响应未带 sessionDir/output（abort 时定位失败会话需翻 steps 数组） | 📖 追踪（agent-gateway run 失败会带；workflow 层可后续增强） |
| 4 | 超时检查只在委派前后，judge 求值跨 deadline 不触发整体超时（judge 有内部 60s 兜底） | 📖 追踪（影响小） |
| 5 | `--file "demo.v2"` 报 INVALID_DECLARATION，语义更接近 UNKNOWN_WORKFLOW/INVALID_PARAMS | 📖 追踪（错误码粒度可后续优化） |

## 合规确认（做得对的）

- spec 决策表 7 项全落代码：新建 src/workflow/ / 声明式步骤（meta 只 shape 校验） / 确定性+judge 四类型判据 / workflow CLI / 纯编排（无 bash/fs 业务执行） / dsh 蓝本（fatal/null 二分、stopReason 四态、delegate/evaluate/spawnSync 三层 seam） / goal 边界（零 goal 集成）
- 模块边界：`grep "agent-gateway" src/workflow/` 全为 CLI 字符串/注释/文档，零 import
- 路径穿越防护：白名单 `^[a-z0-9][a-z0-9-]*$`
- 已知坑全避开：baseline 两条降 warning、spawnCompat .cmd EINVAL → cmd /c、GBK 判定只用直连 ENOENT、测试串行
- 流程合规：plan 43 状态"进行中"（验收未完未擅改）；文档三件套一致；git 改动范围 = plan 变更范围
- 测试覆盖与 spec 测试接缝五条一一对应，全注入零真实 agent-gateway 调用

## 审查建议落地自证

- 修复后 `npm run verify` 全绿（25/25 check + workflow 38 测试 + 全量 53+ 组 + 解耦/存储断言）
- 新增用例实证：裁决 `{"ok":false}` 但退出 0 → workflow judge 判 fail → abort（stopReason:"aborted"）；裁决非 JSON → ERR_WORKFLOW_JUDGE_FAILED（非兜底 ERR_WORKFLOW）
