# Design: judge agent（独立验证 agent 验收大脑任务）——落地设计

> 创建日期: 2026-08-10 03:40
> 场景: spec `specs/judge-agent.md` 决策表已定（独立 judge agent / 手动触发 / kimi acp / 工具面参考原项目 review.ts），本 design 落地：verdict JSON 结论模板 + 验证消息模板 + judge CLI 命令 + 工具面接线。judge = 壳内第二个 kimi session（可复用），验证基于 **trace 分析证据（A 方案唯一）**，不信任大脑结论自述。
> 关联 spec: `project_develop_docs/specs/judge-agent.md`
> 版本: v1

## 0. 一句话（trivial）

主 agent 手动调 `openhands-cli judge`：spawn/resume 一个 judge kimi 会话 → 注入验收标准 + **trace 分析证据**（errHits/工具统计）→ judge 判读 → 输出**结构化 JSON verdict**（pass/fail + 证据 + 缺失），CLI 解析校验后返回——主 agent 程序化消费，不用读自由文本。**judge 只以 trace 为证据（A 方案，2026-08-10 用户复核）**，不注入事件流、不越权 bash/read（消息内纪律软约束提醒）。

## 1. 核心决策（spec 决策表 → 本 design 落点）

| spec 决策 | 落地 |
|----------|------|
| 独立 judge agent（第二个 kimi session，可复用） | `judge --session <id>` resume 复用；无 → sessionNew spawn（kimi acp，同大脑配置） |
| 手动触发 | CLI 命令驱动（主 agent 跑 judge 命令），无事件自动触发 |
| 工具面参考原项目 review.ts | **trace 分析唯一证据（A 方案）**：注入 `mytiny-trace show --json` 的 errHits/工具统计（机器记录，判断"是否完成"的收敛确定性证据）；**不注入大脑事件流**；judge 无 bash/read 越权面（kimi 会话内置工具暂无法硬禁 → 验证消息纪律软约束"只以 trace 判读"） |
| 验证基于确定性证据，防作弊 | 证据注入验证消息（**trace 分析**——A 方案唯一）；judge 判定要求引用证据来源；大脑自述与工具证据不一致 → fail（spec 验证点 3） |
| 判定权在消费方 | CLI 只组装证据 + 解析 verdict JSON，**不做语义判定**（verdict 由 judge LLM 产出，消费方主 agent 判定） |

## 2. verdict JSON 结论模板（judge 输出契约）

judge 会话最终输出必须是**单个 JSON 对象**（CLI 从最终输出解析，容错提取）：

```json
{
  "verdict": "pass",
  "summary": "一句话结论",
  "evidence": [
    { "source": "trace", "detail": "证据内容/关键摘录" }
  ],
  "missing": [],
  "checked_at": "2026-08-10T03:30:00.000Z"
}
```

| 字段 | 类型 | 必填 | 语义 |
|------|------|------|------|
| `verdict` | `"pass" \| "fail"` | ✅ | 验收判定（CLI 校验枚举） |
| `summary` | string | ✅ | 一句话结论 |
| `evidence` | array | ✅ | 证据清单（每条 = 来源 + 摘录）——必须来自工具拿到的确定性证据 |
| `missing` | array | fail 时 | 缺什么（验收未达成项） |
| `checked_at` | string | ✅ | 验证时间（ISO） |

**防作弊**：evidence.source 限定枚举（**trace**——A 方案唯一证据源）；judge 输出非 JSON 或 verdict 非枚举 → CLI 报 `ERR_JUDGE_VERDICT_MALFORMED`（不吞，消费方知晓 judge 未按模板输出）。

## 3. 验证消息模板（发 judge session 的 prompt）

```text
你是验证 agent（judge）。独立核验大脑任务产物，不信任大脑自述——判定必须基于
你拿到的确定性证据（工具输出），大脑结论与证据不一致时判 fail。

## 验收标准
{acceptance}

## 证据源（唯一：trace 分析）
- trace 分析：{trace_json}（mytiny-trace 的 errHits/工具统计——机器记录的确定性证据）

## 纪律（越权提醒）
你只以上面的 trace 分析为证据判断任务是否完成；**不要越权使用 bash/read 访问文件或执行命令**——证据已全部注入，无需自行探索（A 方案：judge 以 trace 判读）。

## 输出要求
只输出一个 JSON 对象（无其他文字、无 markdown 代码块），格式：
{"verdict":"pass"|"fail","summary":"...","evidence":[{"source":"trace","detail":"..."}],"missing":[...],"checked_at":"ISO时间"}
verdict 判 pass 仅当 trace 证据显示任务达成；缺任一 → fail + missing 列出缺什么。
```

模板占位符（CLI 注入）：`{acceptance}` = `--acceptance` 参数；`{trace_json}` = mytiny-trace show --json 分析输出（证据唯一来源）；`{cwd}` = 工作目录。

## 4. judge CLI 命令（产出类需求 → CLI，硬规则）

```
openhands-cli judge --acceptance "<验收标准>" \
  --trace <traceId> [--session <judge会话id>] \
  [--workdir <cwd>] [--timeout S]
```

**流程**（CLI 一次调用 = spawn/resume → 注入 → 等 verdict）：

```mermaid
sequenceDiagram
    participant MA as 主 agent
    participant CLI as openhands-cli judge
    participant C as openhands-client
    participant J as judge session (kimi acp)

    MA->>CLI: judge --acceptance "..." --trace <id>
    CLI->>CLI: mytiny-trace show <id> --json 取分析（errHits/工具统计）
    CLI->>C: 无 --session ? sessionNew : sessionPrompt(复用)
    C-->>CLI: judge session id
    CLI->>C: sessionPrompt(judge, 验证消息模板+验收标准+trace 证据)
    loop 轮询（timeout 有界）
        CLI->>C: sessionListFull 查 judge 状态
        C-->>CLI: execution_status
    end
    CLI->>C: sessionFinalResponse(judge) 读最终输出
    C-->>CLI: verdict 文本
    CLI->>CLI: 解析校验 JSON（容错提取，枚举校验）
    CLI-->>MA: {"status":"ok","data":{"verdict":{...}}}（CLI Harness JSON）
```

**关键点**：
- **复用语义**：`--session` 给 → 直接 sessionPrompt（kimi 历史累积 = 验证标准稳定，spec 决策）；无 → sessionNew 新 spawn
- **等 verdict**：发消息后轮询 judge 会话 `execution_status` 到 `finished`（复用 state_update 语义），有界 `--timeout`（默认 300s），超时返回 `ERR_JUDGE_TIMEOUT`（verdict 未产出）
- **verdict 解析容错**：LLM 输出可能带 ```json 块/前后缀——CLI 提取首个 `{...}` JSON 块解析；解析失败/verdict 非枚举 → `ERR_JUDGE_VERDICT_MALFORMED`
- **证据组装（A 方案，trace 唯一）**：`--trace`（必填）→ exec mytiny-trace show --json 取 errHits/工具统计注入（证据唯一来源；分析失败 → `ERR_JUDGE_TRACE_UNAVAILABLE`，不降级注入路径——judge 无 read 工具）；**不注入大脑事件流**

## 5. 工具面接线（复用，不新建）

| 能力 | 来源 | 形态 |
|------|------|------|
| trace 分析（唯一证据） | `built-in-cli/trace`（mytiny-trace show --json） | exec 注入（errHits/工具统计；失败 → ERR_JUDGE_TRACE_UNAVAILABLE） |
| judge 会话管理 | openhands-client sessionNew/sessionPrompt/sessionFinalResponse/sessionListFull | CLI 复用 |
| 越权软约束 | 验证消息纪律段（A 方案：kimi 会话内置工具暂无法硬禁 → 消息内提醒"只以 trace 判读，不越权 bash/read"） | 消息注入 |

## 6. 边界（不改动）

- 不改官方 goal 循环（spec 决策：不走官方 judge）
- 不做事件自动触发（spec 决策：手动，watcher 后续）
- 不新增 agent runtime（judge = kimi acp 复用）
- openhands-client 封装层加 `sessionOps` 会话直通（newSession/sendMessage/events/finalResponse/status 薄封装，**不改状态机语义**）；CLI 新命令在 openhands-cli/commands/judge.ts + registry 挂载

## 7. 验收标准

1. `openhands-cli judge` 命令注册（help --json 可见）+ CLI Harness 合规
2. verdict JSON 模板：judge 输出解析（容错提取 + 枚举校验 + MALFORMED 错误码）
3. 证据组装（A 方案）：`--trace` 必填，trace 分析注入验证消息（含越权纪律段），无事件流注入（单测断言）
4. 复用：`--session` 复用走 sessionPrompt；无 → sessionNew（单测断言调用序列）
5. 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环
