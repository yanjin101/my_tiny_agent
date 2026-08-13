# 测试实例：workflow + develop-service 端到端实跑（真实 kimi 委派全链路）

> 创建日期: 2026-08-14 08:30
> 场景: plan 44/45/46/47 建成 cordis 服务插件生态（capability 委派底座 + develop-service 开发流程 + judge-service 验证裁决），但**capability 真实 delegate（非 mock）从未端到端跑过**——测试全 mock，遗留验证点。用户从候选方向选"1"：workflow + develop-service 端到端实跑（真实 kimi 委派验证全链路）。模板：integration-test-workflow。

## 任务定位（一句话）

验证全链路真实可用：主 agent bash 调 workflow CLI → CLI 进程内 ctx.plugin(DevelopService + CapabilitiesService + JudgeService) → ctx.develop.run() → executor → capability 委派（**真实 kimi spawn**，非 mock）→ 子 agent 真实产出 → 判据 → 分支路由 → 结果落盘。

## 前置条件（环境事实）

- kimi CLI 可用：`which kimi` 非空（环境 PATH 内 kimi 0.34.0）✅
- capability 声明：`src/capability/runtime/capabilities/` 只有 `coder.md`（judge 用的 verifier 不存在——judge 判据不在本验证范围）
- workflow 声明：`src/workflow/workflows/develop.md`（五步）存在
- 临时产物目录：验证产物用 `.mypi/e2e-workflow/`（gitignore 内，不污染仓库）

## 预期行为 → 可验证判据（需求契约）

| # | 预期行为 | 可验证判据 |
|---|---------|-----------|
| 1 | workflow CLI 装配两插件后 run 单步声明 | `npx tsx src/workflow/bin.js run --file <临时单步声明>` 退出码 0，输出含 `"status":"ok"` |
| 2 | 真实 kimi 委派（非 mock） | 委派结果 ok=true（DelegationResult.ok）；`.mypi/capability/coder/` 下有本次 run 落盘产物（result.json + stdout.txt） |
| 3 | 子 agent 真实产出可验证文件 | 临时单步声明要求子 agent 创建 `{path}.md` 含标记串——`grep:` 判据命中（标记串在文件内，隐含文件存在——loader 单 judge） |
| 4 | 判据执行 + 分支路由 | workflow 结果 `stopReason: "completed"`（pass → done），steps 数组含该步 status pass |
| 5 | 结果落盘 | `.mypi/workflow/{run-ts}/result.json` 存在且含 `"stopReason":"completed"` |
| 6 | 回归不破 | `npm run verify` 全绿（端到端验证不破坏现有测试） |

> 判据 2 是核心遗留验证点——capability delegate 真实 kimi 首次端到端实跑（测试全 mock 从未真跑）。

## 自测试命令名

`npm run verify`（全量）+ 端到端手动脚本（临时单步声明 + run + 断言——见 execute 阶段，不 new 生产服务绕过接线）

## 待确认项

- [x] 临时单步声明放哪（`.mypi/e2e-workflow/` 临时目录，不入仓库——验证产物，用后已清理）
- [x] 真实 kimi 委派耗时预期（每次 spawn kimi 子 agent 可能数十秒——本次 6.6s，单步一次委派，可控）

## 验证结论（2026-08-14）

**全部 6 条判据绿——端到端全链路真实打通**：
1. ✅ run 退出码 0 + `"status":"ok"`（CLI 装配两插件后 run 探针声明）
2. ✅ **真实 kimi 委派（核心遗留验证点，首次端到端实跑）**——DelegationResult ok=true + sessionDir `.mypi/capability/coder/2026-08-13T20-46-14-159Z`（result.json + stdout.txt + stderr.txt 落盘，elapsedMs 6583）
3. ✅ 子 agent 真实产出——probe-output.md 创建（115 bytes），grep 判据命中标记串 E2E-PROBE-MARKER-2026-08-14
4. ✅ `stopReason:"completed"` + 步骤 pass（判据执行 + 分支路由正确）
5. ✅ runDir `.mypi/workflow/2026-08-13T20-46-20-744Z`（result.json + declaration.md 落盘）
6. ✅ 回归 `npm run verify` 全绿（typecheck + 测试 + check --strict + 解耦断言）

**复盘判定（Step 4.5）**：一次性全绿无失败/无卡点/无重复踩坑（唯一小修 = 实例文件硬编码 kimi 路径被 no-user-path 拦截——测试前置文档问题，非被测代码 bug，按 execute.md 允许范围修正）——**无需优化测试 workflow**（无证据支持 C1-C4 方向），直接收尾。

**遗留验证点闭合**：capability 真实 delegate（非 mock）首次端到端实跑成功——plan 44 交接笔记标注的"delegate 真实 kimi 调用未实跑（测试全 mock）"已闭合。

