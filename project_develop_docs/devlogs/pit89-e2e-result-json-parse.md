# 坑 89：e2e_result 全串 JSON.parse 失败——final_response 文本+JSON 混合误判未完成

> 创建日期: 2026-08-15 23:35
> 场景: plan 66 新工具面 e2e 第 3 轮——大脑 stop_goal 收尾后实际完成了 goal（final_response 含完整结论 JSON：errHits 4 条 + completed:true + 复盘落盘），但 e2e_result 返回 `errHits:[]`、`completed:false`、`err_hits_parsed:false`——误判"未完成"。

## 现象

- 大脑 final_response 形态：`收到停止收尾指令。...本轮 goal 最终结论（验收达成，errHits 非空）：\n\n```json\n{"goalKey":...,"completed":true,"errHits":[...4 条...]}\n```\n\n已按停止收尾指令结束。`
- e2e_result 解析：`JSON.parse(全串)` 失败（文本 + json 代码块混合，非纯 JSON）→ catch → `errHitsParsed=false` → 系统判定"未完成"
- 实际：大脑结论**正确且完整**（errHits 非空）——误判掩盖了真实达成

## 根因

`src/openhands-tools/e2e-mcp.ts` e2e_result 分支：`const parsed = JSON.parse(resp)` **直接解析整个 final_response**。大脑输出可能是三种形态：
1. 纯 JSON（parse 成功）
2. **文本 + ```json 代码块**（stop_goal 收尾指令在结论前加文本——第 3 轮实测形态）
3. 文本 + 无围栏 `{...}` 对象

形态 2/3 全串 parse 失败 → catch → 误判。**stop_goal 的「停止收尾指令」注入是触发条件**——它让大脑在结论 JSON 前加收尾文本，破坏纯 JSON 形态。

## 修复

e2e_result 解析健壮化（e2e-mcp.ts）：
1. 先试 `JSON.parse(resp)`（纯 JSON）
2. 失败 → 遍历所有 ` ```json ... ``` ` 代码块（`/```(?:json)?\s*([\s\S]*?)```/g`），逐个试 parse——**取最后一个可解析且含 errHits 的块**（大脑迭代输出多个草稿，最终结论 = 最后一个；第 3 轮实测 10 个 json 块，块 9 = 最终完整结论 errHits 4 条）
3. 无可用代码块 → 提取首个 `{` 到最后一个 `}` 子串（`/\{[\s\S]*\}/`）再 parse
4. 全部失败 → errHitsParsed=false（真未判定）

验证：真实第 3 轮 final_response（10 个 json 块）→ 解析出 errHits 4 条 + completed:true + err_hits_parsed:true（修复前全 false）。

## 预防分流

- **🔒 代码（本修复）**：e2e_result 提取 json 代码块/对象块再解析——不再全串 parse
- **📖 agent.md 纪律（待补）**：e2e_result 是"程序判定"路径——大脑 final_response 可能被收尾指令污染成混合形态；**改结论输出协议时（如 stop 收尾文本）必须同步 e2e_result 解析**（协议与解析同改）
- **📖 案例**：e2e 判定"未完成"时先看 final_response 原文（是否 JSON 被文本包裹）再下结论——本坑误判掩盖了真实达成

## 验证

- 单测：`{"errHits":["a"]}` ✅ / 文本+```json 块 ✅ / 文本+对象 ✅ / 非 JSON → 未判定 ✅
- e2e-mcp: 38 passed, 0 failed + check --strict 25 项通过
- 已知无关 flaky：transport-openhands WS 重连 waitFor 超时（既有时序问题，单独重跑通过）
