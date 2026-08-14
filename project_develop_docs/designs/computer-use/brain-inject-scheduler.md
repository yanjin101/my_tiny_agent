# 大脑注入统一调度 — Design（共享底层 injectBrainMessage，目标终态）

> 创建日期: 2026-08-15 01:35
> 场景: 对应 spec `project_develop_docs/specs/computer-use/brain-inject-scheduler.md`（pit90 根治：共享注入底层 + 语义隔离）。描述目标终态（共享模块 + 两宿主 + 归档），无过程标记。

## 目标终态

注入大脑的"busy 保护 + sendMessage"抽为共享模块 `injectBrainMessage`（agent loop 注入统一入口）；两个宿主共用——brain_link hook（小脑完成信号，run=true 唤醒）+ e2e_steer（主 agent 纠偏，run=false 入队）；旧 openhands-mcp steer 归档。注入语义隔离：steer 消息不进 brain_link hook 队列（防洗脑）。

## 类型先行（单一事实源）

```ts
// 共享模块（src/openhands-tools/brain-inject.ts 或 brain-link 导出）
interface BrainInjectionOptions {
  /** run=true（默认）：busy 保护后 sendMessage 唤醒 agent loop；run=false：纯入队（不触发 run、不进打断路径） */
  run?: boolean;
}
/** 注入大脑统一入口：busy 保护（run=true 时，pit90）+ sendMessage。
 *  queued:false + skipped:"busy" = run=true 且大脑持续 busy（超时放弃，不打断）；queued:true = 已注入/已入队 */
async function injectBrainMessage(
  client: OpenHandsClient,
  brainSessionId: string,
  content: string,
  opts?: BrainInjectionOptions,
): Promise<{ queued: boolean; skipped?: "busy" }>;
```

## 架构图（两宿主 → 共享注入底层 → 大脑）

```mermaid
graph TD
    subgraph "注入宿主（语义隔离）"
        HOOK[brain_link hook<br/>小脑完成信号 → 构造小脑第 N 步完成内容]
        STEER[e2e_steer（外界消息接收器）<br/>主 agent 纠偏 content]
    end

    subgraph "共享底层（agent loop 注入统一入口）"
        INJ[injectBrainMessage<br/>busy 保护（run=true）+ sendMessage]
    end

    subgraph "agent-server"
        MSG[大脑消息列表<br/>append + 顺序消费]
        LOOP[大脑 agent loop<br/>kimi 下一轮 prompt 消费]
    end

    HOOK -->|injectBrainMessage run=true| INJ
    STEER -->|injectBrainMessage run=false| INJ
    INJ -->|sendMessage append| MSG
    MSG -->|kimi 消费| LOOP
```

## 时序图（e2e_steer 入队 → 大脑自然消费）

```mermaid
sequenceDiagram
    participant M as 主 agent e2e_steer
    participant E as e2e-mcp
    participant I as injectBrainMessage<br/>（共享底层）
    participant A as agent-server 消息列表
    participant B as 大脑 agent loop

    M->>E: e2e_steer {content}
    E->>E: resolveBrainClient 定位大脑会话
    E->>I: injectBrainMessage(content, run=false)
    I->>A: sendMessage append（不触发 run，不打断）
    I-->>E: { queued: true }
    E-->>M: { queued: true }
    Note over A,B: 大脑当前轮结束 → 下次注入（hook 完成信号 run=true）触发 run
    A->>B: kimi 下一轮 prompt 含未消费 user 消息（含 steer）
```

## 时序图（brain_link hook 注入 → 共享底层 busy 保护）

```mermaid
sequenceDiagram
    participant S as 小脑执行结果
    participant H as brain_link hook（injectBrain）
    participant I as injectBrainMessage（共享底层）
    participant C as agent-server 状态查询
    participant B as 大脑 agent loop

    S->>H: cu_act 执行结果（成功/失败/超时）
    H->>H: 构造内容（thought 归并 + tool_call 摘要 + 小脑第 N 步完成）
    H->>I: injectBrainMessage(content, run=true)
    I->>C: sessionOps.status（busy 检查，pit90）
    alt 大脑 RUNNING（busy）
        I->>C: 500ms 重试 ≤10s 等 IDLE
        Note over I,C: 超时仍 busy → 放弃注入（不打断，stderr 日志）
    end
    I->>B: sendMessage run=true（唤醒 agent loop）
```

## 边界与依赖

### 共享边界（injectBrainMessage 抽离的内容）

- `busy 保护`（Step 13 / pit90：status 查 agent-server 实时 → RUNNING 延迟重试 ≤10s → 放弃不打断）
- `sessionOps.sendMessage`（run 参数化：true 唤醒 / false 入队）
- 从 brain-link `injectBrain`（433-490 行）抽取——injectBrain 保留：brain-session 定位 + 内容构造（thought 归并/tool_call 摘要/节流/熔断——小脑完成信号专属，不共享）

### 依赖（单向）

- injectBrainMessage → openhands-client sessionOps（status + sendMessage）
- brain_link injectBrain → injectBrainMessage（run=true）
- e2e_steer → resolveBrainClient + injectBrainMessage（run=false）
- 无新外部依赖

### 明确不做

- 不改 agent-server（消息队列是原生能力）
- 不做 kimi 打断（pit90 铁律）
- 不合并 hook 队列与 steer（语义隔离，术语表「大小脑链接」）
- 不引入 brain_link → brain_inner_link 改名（登记待拍板）

## 成功标准（与 spec 对齐）

- [ ] injectBrainMessage 抽取（busy 保护 + run 参数化）单测绿
- [ ] brain_link hook 改用共享模块，语义不变（单测断言 injectBrainMessage(run=true) 调用）
- [ ] e2e_steer 入队（injectBrainMessage run=false）→ { queued: true }，大脑下一轮消费（端到端无 "(No response)"）
- [ ] e2e-mcp 工具面 5→6
- [ ] 旧 steer 归档 archive，src/ 无残留
- [ ] check --strict / test / verify 全绿
