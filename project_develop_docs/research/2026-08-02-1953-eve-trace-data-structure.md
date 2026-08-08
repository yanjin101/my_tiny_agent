# Trace 数据结构综合对比研究报告（pi / eve / mypi）

> 创建日期: 2026-08-02 19:53
> 场景: 用户质疑 mypi trace"每 span 一文件 + 读全部重建"的效率不如 pi 的单 JSONL。深入 eve 源码取证其 trace 数据结构（`.eve/traces/` 段存储），三方综合对比，决定 mypi trace 存储应走哪种模式

> 来源: eve 源码（D:/learn/agent/eve/packages/eve/src/harness/local-trace-span-processor.ts、local-trace-retention.ts、agent-trace-span-processor.ts、cli/commands/trace.ts）、pi agent（D:/learn/pi_agent，见 research/2026-08-02-0940-pi-agent-memory.md）、mypi 现状（.agents/skills/mypi-hooks/trace/handler.mjs、built-in-cli/trace/src/reader.ts）
> 调研日期: 2026-08-02

## 0. 白话导读

**三种"存 trace"的思路**：
- **pi**：一个 JSONL 文件，一行一个事件——像流水账，读一次全读完
- **eve**：一个 trace 一个文件夹，里面每个 span 单独一个标准格式文件——像档案柜，每份档案一个文件
- **mypi 当前**：抄 eve 的档案柜（每 span 一文件），但没抄标准格式和原子写——**既没档案柜的标准性，也没流水账的效率**

## 1. eve 的 trace 数据结构（取证）

### 1.1 存储布局

```
.eve/traces/v1/<traceId>/segments/<spanId>.otlp.json
```

- **每 span 一个文件**（`<spanId>.otlp.json`）
- 目录：`v1/`（schema 版本）+ `<traceId>/`（trace 分目录）+ `segments/`（段目录）
- 写：`atomicWriteFile`（原子写：写临时文件 → rename，防半写）——`local-trace-span-processor.ts:70-72`
- 格式：OTLP/JSON（`JsonTraceSerializer.serializeRequest([span])`，OpenTelemetry 标准序列化）

### 1.2 不可变段设计（核心语义）

```ts
// local-trace-span-processor.ts:41-42 注释
"Segments are added, never rewritten, so this directory's mtime is the
instant the trace last received a span."
```

- **段只增不重写**：每个 span 落盘后永不修改——目录 mtime = 最后一次收到 span 的时刻
- 这个 mtime 是 **retention 的活跃度信号**（判断"这个 trace 多久没更新了"）

### 1.3 读取（trace.ts）

- `listLocalTraces`：readdir `v1/` 找 traceId 目录 → `readTrace` 逐个 readFile 读 span 文件（**N 次读，O(N)**）+ 内存 buildTree
- 与 mypi 当前完全相同的读取模式（N 次 readFile）

### 1.4 保留策略（local-trace-retention.ts）

| 参数 | 值 | 语义 |
|------|-----|------|
| `LOCAL_TRACE_MAX_AGE_MS` | 7 天 | 超过未更新的 trace 可清 |
| `LOCAL_TRACE_MAX_TOTAL_BYTES` | 512MB | 总量上限 |
| `LOCAL_TRACE_RETAIN_COUNT` | 20 | 至少保留 20 个 |
| `LOCAL_TRACE_QUIESCENCE_MS` | 5 分钟 | 静默期：最近 5 分钟写的 trace 不删（防误删正在写的；原子写 temp 文件 5 分钟后才回收） |
| `activeTraceIds` | 运行时 | 活跃会话的 trace 永不清理 |

- 清扫按 **trace 目录**为单位（removedTraces 计数 trace 目录，不是 span）

## 2. 三方案综合对比

| 维度 | pi（单 JSONL） | eve（每 span 一 OTLP 文件） | mypi 当前（每 span 一 JSON） |
|------|---------------|---------------------------|------------------------------|
| 存储 | 1 个 `.jsonl` | `<traceId>/segments/<spanId>.otlp.json` | `<traceId>/<spanId>.json` |
| 写 | append 一行 | **原子写**（temp + rename） | writeFileSync 直接写 |
| 读/重建 | **O(1)** 一次读 + 逐行 parse + 内存 Map | O(N) 逐个 readFile + buildTree | O(N) 逐个 readFile + buildTree |
| 格式标准 | 自造（11 条目类型） | **OTLP 标准**（外部 OTel 工具可消费） | 自造 |
| 不可变 | ✅ append-only | ✅ 段不重写 | ✅ 独立文件天然不可变 |
| 原子性 | ❌（append 半行风险，读时容错坏行） | ✅ 原子写 | ❌（可能半写） |
| 外部消费 | ❌ | ✅（标准格式） | ❌ |
| retention | 无 | ✅ 三档 + 活跃保护 + 静默期 | 无 |
| 分支/树 | ✅ parentId 树 | ✅ parentSpanId 树（OTLP 标准字段） | ✅ parentSpanId 树 |

## 3. 关键洞察

**1. eve 也是"每 span 一文件"（O(N) 读）——mypi 当前的设计来源是 eve，不是抄错。**

用户之前质疑"mypi 效率不如 pi"——**eve 同样不如 pi**（O(N) vs O(1)）。说明"每 span 一文件"不是 naive 选择，而是**标准格式 + 不可变段 + 原子写 + 外部消费**的取舍：eve 的 span 文件是 OTLP 标准，任何 OTel 工具链（Jaeger/Tempo 等）可直接消费，这是 O(1) 读换不来的。

**2. mypi 的真正问题不是"每 span 一文件"，而是"自造格式 + 无原子写"。**

mypi 抄了 eve 的"每 span 一文件"（O(N) 读的成本），却**没抄 OTLP 标准（无外部消费价值）也没抄原子写（有半写风险）**——两头不讨好：
- 没有 pi 的 O(1) 读效率
- 没有 eve 的标准格式/原子性/retention

**3. mypi 没有 eve 的 OTel 消费需求。**

eve 用 OTLP 是因为要给外部 OTel 生态喂数据（标准 trace 可以进 Jaeger/Tempo/云端）。mypi 的 trace 消费方只有：人（mypi-trace CLI）+ hook（overseer 分析）——**自造简单格式完全够用**。

## 4. 对 mypi 的建议

**改 pi 式单 JSONL**（`.mypi/traces/<traceId>.jsonl`，每行一个 span）：

| 项 | 改动 | 收益 |
|----|------|------|
| 写 | `appendFileSync` 一行（handler.mjs） | O(1) 写，与 wire 同构 |
| 读 | 1 次 readFile + 逐行 parse + buildTree（reader.ts） | O(1) 读，消除 N 次小文件系统调用 |
| 原子性 | append 半行风险 → **读时容错**（parse 失败跳过该行，kimi/pi 都这样做） | 可接受（崩溃最多丢最后半行） |
| 格式 | 自造 span JSON（不变） | 无外部消费需求，够用 |
| retention | 暂不做；**借鉴 eve 三档模型**（maxAge/maxBytes/retainCount + 活跃保护）列入 Roadmap | 后期加 |

**结论**：mypi 无 OTel 需求 → 不需要 eve 的"每 span 一文件 + OTLP"；有 O(1) 读需求 → 走 pi 的单 JSONL。改完的 trace 与 wire 完全同构（都是 JSONL append-only），存储模式统一。

## 5. 决策依据（对应 mypi trace 改造）

- trace 存储：**单 JSONL**（pi 范式，`<traceId>.jsonl` 每行一个 span）
- 读时容错：坏行跳过（对齐 kimi/pi 的 wire 读取）
- retention：借鉴 eve 三档（maxAge/maxBytes/retainCount + 活跃 trace 保护），Roadmap
- 不引入 OTLP（mypi 无外部 trace 消费）
