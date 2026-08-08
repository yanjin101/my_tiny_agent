# Hook: Overseer 自监督

> 创建日期: 2026-08-02 09:00
> 场景: 观察工具调用密度，检测范围漂移（drift），供后续会话参考改进

## On
tool_execution_end

## Observe
Overseer 是一个 mypi 内部自监督钩子（observe-only），观察工具调用密度，
用于长期学习和改进。不阻断工作流程。

检测链路（纯本地规则，无 LLM 依赖）：
1. `tool_execution_end` → 累计工具调用次数（写 `.mypi/overseer/.state/tool_call_count`）
2. 计数达到阈值（8 次）→ 记录一次"范围漂移"观察（写 `.mypi/overseer/drift.jsonl`，同轮去重）
3. 计数带时间戳，30 分钟未更新视为过期自动归零（防跨会话残留）

## SideEffect
- 写 `.mypi/overseer/.state/tool_call_count`（计数状态，`n|ts` 格式）
- 写 `.mypi/overseer/drift.jsonl`（drift 观察记录，达到阈值时一条）
- 不读取、不修改其他文件；失败仅打印警告，不影响 agent loop
