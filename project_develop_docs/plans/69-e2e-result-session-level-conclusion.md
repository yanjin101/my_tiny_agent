# Plan: e2e_result 会话级结论提取（pit97——结论 JSON 中途输出，final_response 仅文本总结）

> 创建日期: 2026-08-16 02:15
> 场景: e2e 第 6 轮——大脑清理遮挡后确认"中列是观测面板无遮挡"（结论正确，errHits 5 条中途输出），但 e2e_result 只解析 final_response（413 字符文本总结，引用"已输出结论 JSON"未内联）→ errHits 空误判未完成。pit89 已处理 final_response 内多块，本坑是**结论在 final_response 外**（会话中途流）。
> 状态：待实施（明天做）
> 关联: `project_develop_docs/devlogs/pit89-e2e-result-json-parse.md`（final_response 内多块提取——本 plan 是升级：会话级提取）
> Blocked by: 无

## 问题

大脑行为模式：**中途输出结论 JSON（StreamingDeltaEvent content 流）→ 最终 final_response 只文本总结**（"已输出的结论 JSON 即最终结论"）。当前 e2e_result 只解析 final_response → 漏中途结论 → errHits 空误判。

## 变更范围

- 修改：`src/openhands-tools/e2e-mcp.ts`（e2e_result 解析升级：final_response 无 json 块 → 读会话 events 找最后含 errHits 的 json 块）
- 修改：`src/openhands-tools/e2e-mcp.test.ts`（会话级提取测试）
- 不改动：brain-link/screen-mcp/观测页（独立解析层）

## 验收标准

- [ ] final_response 含 json 块（pit89 现状）→ 行为不变
- [ ] final_response 仅文本总结 + 会话 events 中途有结论 JSON → 从 events 提取最后含 errHits 的块（第 6 轮 67b7612c 实测：errHits 5 条应解析出）
- [ ] 会话无结论 JSON（真未完成）→ err_hits_parsed=false 不变
- [ ] npm test + check --strict 全绿

## 实施要点（明天）

1. e2e_result 解析两级：
   - ① final_response 内找 json 块（pit89 逻辑保留）
   - ② 无 → 读会话 events（`/api/conversations/{id}/events/search` 或本地 traces/events/{id}.jsonl）→ 拼接 StreamingDeltaEvent content → 找**最后一个**含 errHits 的 json 块
2. 第 6 轮数据验证：67b7612c 的 final_response 无 json 块，但 events 里有（errHits 5 条）——解析应出 5 条
3. 注意：events 可能很大（112398 条 StreamingDeltaEvent）——只拼 content 文本找 json 块，不全部处理

## 收尾事项（本次会话未提交，明天一并处理）

- 提交批次：观测页 4 bug（pit94）+ pit95 + pit95-2 + pit96 + 第 4 轮耗时分析 devlog
- git status 确认无遗漏（排除 coderead/agent-core/dataflow.md 打字残留）
