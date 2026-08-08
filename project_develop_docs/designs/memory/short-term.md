# mypi 短期记忆设计（会话内记忆）

> 创建日期: 2026-08-01 02:15
> 场景: memory-architecture.md 三层架构中，短期记忆（会话内）三层已实现但无详细设计；长期记忆（第 3 层）设计理念未定，本文档先整理短期记忆，并为长期记忆预留注入点

## 定位与边界

**短期记忆 = 会话内记忆**：agent 一次 `run()` 生命周期内可见的上下文，随会话结束消失（除 wire.jsonl 持久化可供恢复）。

| 层 | 机制 | 生命周期 | 状态 |
|----|------|---------|------|
| Runtime Context | `messages` 数组 + token 估算 | run() 开始 → 结束 | ✅ 已实现 |
| Context Compaction | 阈值压缩 + 三级降级 | run() 内超阈值时 | ✅ 已实现 |
| Session Persistence | wire.jsonl + 恢复 | 跨 run()（同目录可恢复） | ✅ 已实现 |

**与长期记忆的边界**：短期记忆随会话生灭（恢复靠 wire.jsonl 重放）；长期记忆跨会话沉淀（设计理念未定，本设计只预留**注入点**：round 开始处（迭代级）。

## 架构

```
src/agent.ts            ← 编排层：持有 messages、触发压缩、发射事件
src/compaction/         ← 压缩层：shouldCompact / compactHistory / applyCompaction
src/session.ts          ← 持久化层：SessionManager（wire.jsonl）
src/types.ts            ← AgentEvent.context_usage 等共享类型
```

## 1. Runtime Context（第 1 层）

### 职责

`agent.ts` 持有 `this.messages: Message[]`，是 LLM 每次调用看到的全部内容。

### 消息流转

```
run(userInput, history?)
  ├── messages = [system, ...history, userMsg]
  ├── for round in 0..maxRounds
  │     ├── LLM 调用（messages 全量）
  │     ├── 有 tool_call → 执行 → tool result push → 下一轮
  │     └── 无 tool_call → agent_end → 返回
  └── 超 maxRounds → error 强制结束
```

### 关键机制

| 机制 | 实现 | 说明 |
|------|------|------|
| token 估算 | `estimateTokenCount()` | 粗略估算 messages 占用 |
| 上下文事件 | `emitContextUsage()` → `context_usage` | TUI 输入栏右侧 `ctx: XX.X%`，>80% 黄色警告 |
| 轮次上限 | `maxRounds`（默认 15） | 超限强制结束 |
| 压缩阈值 | `maxContextTokens`（默认 100 万） | 与 compaction 联动 |

## 2. Context Compaction（第 2 层）

### 职责

Runtime Context 超阈值时，把早期轮次压缩为 LLM 摘要，延长单会话有效轮次。

### 触发与执行（agent.ts 每 round 开始）

```
round 开始
  ├── shouldCompact(messages, config)?  → 超阈值
  │     ├── compactHistory(messages, llm)   ← 三级降级
  │     │     ├── ① 截断大工具输出（免 LLM）
  │     │     ├── ② LLM 摘要 older region（extractConcepts/extractTasks）
  │     │     └── ③ 兜底 fallback（buildFallbackSummary）
  │     └── applyCompaction(result)          ← 摘要替换旧消息
  └── 继续本轮
```

### 压缩产物格式

```
[system] 【会话摘要】用户询问了 A，通过 B 工具得到 C，确定了 D 方案...
[user] 最近 N 轮原始消息（保留 verbatim）
```

### 边界

- 只读 messages，不写 session（压缩结果在内存中）
- 不依赖长期记忆（独立演化）

## 3. Session Persistence（会话持久化）

### 职责

把 run() 的完整事件流写入 `wire.jsonl`，支持 `--continue` / 会话恢复重放。

### 接口（SessionManager）

| 方法 | 作用 |
|------|------|
| `init(title?)` | 初始化会话（建目录 + state.json） |
| `log(record)` | 追加一条 WireRecord（事件流） |
| `readWire()` | 读取全部事件 |
| `loadMessages()` | 还原为 messages（含 reasoning_content 回传） |
| `setTitle(title)` | 更新会话标题 |

### 恢复流程

```
新 run() 带 history → loadMessages() → messages 还原 → 继续对话
（相当于 kimi code 的 --continue：纯线性回放，无索引/摘要）
```

## 接口定义汇总

```ts
// compaction（已有导出）
shouldCompact(messages, config): boolean;
compactHistory(messages, llm): Promise<CompactionResult>;  // 三级降级
applyCompaction(result): Message[];

// session（已有）
class SessionManager {
  init(title?): Promise<void>;
  log(record): Promise<void>;
  readWire(): Promise<WireRecord[]>;
  loadMessages(): Promise<Message[]>;
}

// agent（已有成员）
private messages: Message[];
emitContextUsage(): void;          // → context_usage 事件
```

## 模块边界

| 关系 | 规则 |
|------|------|
| agent → compaction | 编排压缩（agent 是唯一调用方） |
| agent → session | 会话读写（index.ts 经 SessionManager 装配） |
| compaction ↔ session | 独立（压缩不写 session） |
| 长期记忆（未定） | 预留注入点：round 开始处（system prompt 组装位置） |

## 与长期记忆的接口预留

长期记忆设计理念未定，但注入点在短期记忆中已确定：**`agent.ts` 每 round 开始的 system prompt 组装处**——长期记忆注入器（未来）在此拼入记忆段（eve turn.started 模式）。短期记忆本身不感知长期记忆的存在。

## 成功标准

- [ ] 文档描述的机制与代码一致（messages 流转 / 三级压缩 / wire.jsonl 恢复）
- [ ] 接口定义与现有导出一致（compaction/session/agent 成员）
- [ ] 长期记忆注入点已标注（round 开始，不阻塞短期记忆使用）
