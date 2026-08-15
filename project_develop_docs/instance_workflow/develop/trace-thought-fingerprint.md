# 任务实例：trace review 思考指纹 + 工具分类占比分析（方案 A）

> 创建日期: 2026-08-15 17:00
> 场景: dsh-anchored-standard 调研发现"工具 schema 身份改变模型首轮推理风格"（we vs let me 思考文本指纹，issue #11 实测 5/5 vs 11/11）。本项目大脑思考文本（reasoning_content）已落盘 `.mypi/traces/events/*.jsonl`（StreamingDeltaEvent 流式），但 trace span 树只建 run/tool span、无 thought span——无法观测"大脑在想什么/想得够不够"。方案 A（用户拍板）：**扩展 trace review 读 events 的 reasoning_content，加思考指纹 + 工具分类占比分析**（不动 span 树/事件加工层）。

## 当前阶段

- Research（dsh-anchored-standard 调研已落盘）→ **Spec/Design/Plan（当前，方案 A 用户拍板）** → Implement → Test → Verify

## 本任务判据/验收要点

1. `mytiny-trace review <events-traceId>` 支持 events/ 原始事件输入（当前拒绝 ERR_TRACE_NOT_FOUND——放开）
2. **思考指纹**：reasoning_content 流式拼接 → 首句风格分类（we/let me/其他）+ 词频统计（we/let's/let me 计数，对齐 dsh 口径）
3. **思考 vs 工具占比**：每轮 reasoning 长度/时长 vs 工具执行时长，推理占比（识别"工具执行快但思考慢"= LLM 决策负担）
4. **工具分类占比**：cu_act（动作）/ cu_observe（观察）/ cu_status（状态）/ cu_memory（记忆）/ 其他 按类别分组统计
5. 向后兼容：conversations/agent_core 的 review 行为不变（ReviewResult 加可选字段）
6. check --strict / npm test / npm run verify 全绿

## 关键决策/上下文（防压缩丢失）

- dsh 观测本质：we/let me 是**思考文本（reasoning）首句风格指纹**，不是工具占用——Minimal schema 锚定"we"协作模式（let me 0.0），Standard 系落回"let me"被动模式（2.0-3.0）
- 数据现状：events/ 有 `reasoning_content`（流式碎片，可能按字拼）+ `type:"text"`/`content`（消息正文）+ `ACPToolCallEvent`（工具调用）；span 树无 thought span（span 层丢思考维度）
- 与本项目相关性：plan 66 的 A/B 实测（扁平 vs 嵌套）需要此分析层——当前只能测耗时，加指纹/占比后能测"轨迹风格是否被工具面改变"（复刻 dsh 实验）
- 混合驱动边界：统计 = 确定性工程（review.ts 纯函数）；判定 = Agent（大脑 C1-C4）

## 待确认项

- 思考指纹首句分类的口径：dsh 用首行 "We need modify…" vs "The user wants/Let me"——本项目按 reasoning_content 首个完整句开头字符/词匹配（we/the user wants/let me/其他）
