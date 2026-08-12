# 坑 80: errHits 空 ≠ 任务未完成（机制自证误当验收判据）+ e2e-mcp 状态残留

> 创建日期: 2026-08-12 10:30
> 场景: 端到端功能验收（e2e-function-acceptance）——大脑自主检测 agent-core-port.md mermaid 错误，结果与 ground truth 完全一致，但 e2e_result 程序判定 completed=False / errHits=[]。

## 坑 A: errHits 空被误当"未完成"判据

### 现象

- 大脑自主闭环完成：结论"图1 语法错误，文档 62 行，`{cwd}` 触发 DIAMOND_START，图2/3 通过"——与独立 ground truth（check-mermaid）**完全一致**
- 但 `e2e_result` 返回：`completed: False` / `errHits: []` / `err_hits_parsed: False`
- 按"errHits 非空 = 完成"的旧验收语义，会误判为**未完成**

### 根因

- **errHits 语义 = "工具调用错误计数"**（TraceRecorder 统计 isError 的 tool terminal），不是"任务完成度"
- 本次大脑执行**所有工具都成功**（无工具报错）→ errHits 空 → 但这恰恰说明执行顺利，任务结果（conclusion）是对的
- 把"errHits 非空"当验收判据 = **机制自证**（原项目 mermaid-preview-not-open 坑同源：errHits 是过程证据，不是结果）

### 修复

- 端到端验收判据改为**结果 vs ground truth**（e2e-function-acceptance 模板核心）：final_response 结论与独立事实核对一致 = 通过
- errHits 仅作过程参考（工具错误多 = 执行质量差），不作验收判据

### 预防（分流）

- ✅ 已固化：e2e-function-acceptance 模板"验收成功标准 = 结果与独立事实核对一致，errHits 非空不是完成判据"（坑引用）
- 📖 待登记：e2e-mcp `e2e_result` 的 `completed`/`errHits` 字段语义说明——completed 基于 errHits 的判定本身是误导，建议改基于 final_response 结论（登记 e2e-mcp 待办）

## 坑 B: e2e-mcp 状态残留（engine.state running）导致 e2e_spawn 失败

### 现象

- `e2e_spawn` 返回 `[ERR_OPENHANDS_CLIENT_COMMAND] goal 要求状态 ∈ [idle]，当前 running`
- 壳侧会话列表全是 finished，无 running——但 `.mypi/openhands/e2e-mcp-brain/engine.state` 残留 `running`

### 根因

- e2e-mcp 用独立 state dir（`${ENV.stateDir}/e2e-mcp-brain`），上次测试的会话状态残留未清理
- e2e_spawn 建会话读本地 state 断言 [idle]，残留 running → 失败

### 修复

- 手工重置 `e2e-mcp-brain/engine.state` 为 idle（测试前置准备）

### 预防（分流）

- 📖 e2e 测试前置：起 e2e-mcp 前检查 `e2e-mcp-brain/engine.state` 非 idle → 重置（测试环境准备清单，**2026-08-12 已登记 e2e-function-acceptance 模板 Step 2 前置 + plan 34 Step 3 前置**——兑现落点；plan 34 集成验证曾原坑复发，处置见 audits/2026-08-12-brain-link-service-postmortem.md）
- 🔒 候选：e2e-mcp 的 e2e_spawn 失败时给更明确错误（提示 state 残留）+ 提供 cleanup 语义（待评估）
