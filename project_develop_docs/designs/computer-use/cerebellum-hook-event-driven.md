# cerebellum-hook-event-driven — 小脑输入输出化 + hook 事件驱动（设计终态）

> 创建日期: 2026-08-14 11:50
> 场景: 大小脑架构重构（spec: `specs/computer-use/cerebellum-hook-event-driven.md`）——小脑降为纯执行器（输入→输出，无结论），大脑唯一决策者，控制通道 hook 事件驱动。本文件描述目标终态。

## 架构总览（2026-08-14 二拍终态：小脑确定性执行）

```mermaid
graph TD
    subgraph "大脑（被管会话，唯一决策者）"
        BRAIN[大脑<br/>判断小脑输出 → 决策下一步动作]
    end

    subgraph "brain-link（:8125，大脑工具面 + 执行宿主）"
        CU[cu_act 确定性执行<br/>直接调 screen-tools]
        HOOK[hook 检测<br/>执行结果 → 注入大脑决策请求]
        TRACE[cu_trace 全量回溯<br/>cu_get_events 增量事件]
    end

    subgraph "screen-tools（:8123，确定性执行层）"
        ST[screen_* 13 个<br/>白名单，程序直接调用]
    end

    subgraph "agent-server（:8000，会话/注入）"
        CONV[会话管理<br/>send_message + run 自动唤醒]
    end

    subgraph "小脑 kimi 会话（暂留不注入）"
        CB[小脑会话<br/>闲置，稳定后清理]
    end

    BRAIN -->|cu_act 原子下发| CU
    CU -->|直接调用（无 LLM 文本注入）| ST
    ST -->|执行结果（成功/失败/超时）| HOOK
    HOOK -->|注入决策请求| CONV
    CONV -->|唤醒| BRAIN
    BRAIN -->|cu_trace 回溯| TRACE
    TRACE -.->|历史事件查询| CONV
    CB -.->|暂留不参与执行| CONV
```

> **二拍核心**：小脑执行链路无 LLM——cu_act → brain-link 程序直接调 screen-tools，工具必然执行（消除 LLM"未执行工具即停"的不可控，根因实证 pit89 深化）；小脑 kimi 会话暂留不注入（身份保留，稳定后清理）。

## 事件驱动闭环（时序，2026-08-14 二拍：确定性执行）

```mermaid
sequenceDiagram
    participant B as 大脑（决策者）
    participant BL as brain-link（执行宿主）
    participant ST as screen-tools（确定性执行）
    participant AS as agent-server（注入）
    participant CONV as 大脑会话

    B->>BL: cu_act {tool, args}（决策指定工具+参数）
    BL->>ST: 直接调用 screen_*（程序调用，无小脑 LLM 文本注入）
    ST-->>BL: 执行结果（成功/失败/超时）
    BL->>BL: hook 检测执行结果 → 构造决策请求（结果摘要）
    BL->>AS: 注入大脑（sendMessage run=true 唤醒）
    AS->>CONV: 大脑被唤醒决策
    CONV->>B: 判断结果 → 决策下一步（指定 tool+args）
    B->>BL: cu_act {tool, args}（循环至 goal 完成）
    B-->>AS: 结论（判断完成，非小脑产出）
```

## steer 机制（打断式运行时纠偏，2026-08-14 双实测 + 方案 C 定稿）

> **steer = 运行时纠偏原语**（术语表）：向进行中大脑会话注入消息并唤醒（打断式近似实现，非 dsh next-step 注入——kimi 协议未实现）。

**机制（双实测 + 方案 C，勿用 stop/cancel）**：
- **注入**：`POST /api/conversations/{id}/events` body `{"role":"user","content":[{"type":"text","text":...}],"run":true}`（sessionPrompt/send_message）——run=true 自带打断唤醒
- **两态语义**（方案 C 定稿，三轮复测实证）：运行中注入 = supersede 打断当前 ACP prompt → 大脑立即处理新消息（实时 steer）；歇着（finished/idle）注入 = run() 启动新 run → 唤醒跑一轮。**注入即完成，无需 resume/stop**
- **弃 goal 循环**：注入（send_message）无条件 stop_goal_loop（event_service.py:702 `if not _from_goal_loop: await self.stop_goal_loop()`）——注入与 goal loop 天生互斥，goal loop 死则 judge 验收缺失、大脑停在"等待 hook"；方案 C 大脑 = 普通会话（非 goal loop），结论由大脑自主判断输出 JSON（final_response 承载）
- **实测数据**：c742a29b 直接注入 → +2s running → +8s finished → resume → running（goal loop 场景恢复成功）；bff66e4a stop → 注入 → resume 失败（stop 弄死 agent）；第三轮 ff477271 注入唤醒 finished 会话（13:43:47 finished→running）——方案 C 场景注入即唤醒

**落地形态**：
- `steer_start` 命令（openhands-mcp 命令面，参考 followup.ts 形态）——参数 session + content；内部 = 注入 + 状态返回（方案 C 后**无 resume 兜底**——普通会话无 goal loop，`goalResumeAny` 会报 no_resumable_goal）
- brain-link hook 注入大脑（injectBrain）走注入机制（sendMessage run=true，**无 goalResumeAny**）
- e2e_spawn 大脑 = 普通会话（sessionNew + 注入初始指令，**不 goalStart**）
- sessionOps 保留 `goalResumeAny`（其他消费方可能用，steer 不再调用）

## 类型定义（先于实现）

```ts
// 小脑单动作指令（cu_act——结构化 {tool, args}，2026-08-14 用户拍板）
// 参考原项目"一步 = 一个引擎 screen_* 工具调用"粒度标准（SKILL.md:109）：
// 大脑决策 = 指定具体工具 + 参数 JSON；小脑只执行传入的原子调用，零判断。
// 弃自由文本 instruction——抽象描述把"选工具+填参数"泄漏给小脑（第四轮实证卡住）。
interface CuActArgs {
  tool: string;                 // ∈ screen_* 白名单（如 "screen_perceive"）
  args: Record<string, unknown>; // 工具参数（如 {target_hwnd: 1182174}）
}

// 完成信号（hook 检测判定）
interface HookCompleteSignal {
  seq: number;                // 事件缓冲 seq
  toolName: string;           // ∈ screen_* 白名单
  status: "completed";        // 执行完成（pending 不触发）
  at: string;
}

// 大脑注入消息（hook → agent-server send_message）
interface BrainInjectionMessage {
  step: number;               // 小脑第 N 步
  outputSummary: string;      // 事件加工后摘要（thought 归并 + tool_call 摘要）
  request: string;            // "请决策下一步动作（要不要做某件事/做什么）"
}

// 事件加工（brain-link 侧确定性）
interface ProcessedEvent {
  seq: number;
  type: "thought_block" | "tool_call_summary" | "state_change" | "raw";
  content: string;            // 归并后思考块 / 工具调用摘要 / 状态
  at: string;
}

// 全量回溯（cu_trace）
interface CuTraceArgs {
  after?: number;             // 游标增量，与 cu_get_events 衔接
  limit?: number;
  type?: "tool_call" | "agent_message" | "state_update" | "all";
}
interface CuTraceResult {
  events: ProcessedEvent[];
  next_after: number;
}
```

## 组件边界与依赖

| 组件 | 职责（终态） | 不做什么 |
|------|-------------|---------|
| **小脑** | 收到单动作指令 → 执行一次 screen_* → 结果回事件流；无 workflow 自主循环、无结论产出 | 不自主决定后续动作、不判断结果对错、不产出 stage_report/output 结论 |
| **brain-link** | ① cu_* 工具面：cu_act（单动作下发）/ cu_trace（全量回溯）/ cu_get_events（增量）；② hook 宿主：检测完成信号 → 注入大脑决策请求；③ 事件加工：thought 碎片归并 + tool_call 摘要 | 不做决策（决策归大脑）、不直接感知屏幕 |
| **agent-server** | 会话/事件流/消息注入（send_message + run 自动唤醒）——通用 agent 抽象，复用不改 | 不耦合大小脑业务逻辑 |
| **大脑** | 被注入唤醒 → 判断小脑输出 → 决策下一步动作 → cu_act 下发；goal 完成时判断结论 | 不直接感知屏幕、不执行 screen_* |

**依赖方向**：brain-link → agent-server（注入端点 + 事件流）；brain-link → 小脑会话（控制下发）；大脑 → brain-link（工具面）。agent-server 不依赖大小脑业务。

## 与现有机制的关系

- **cu_get_events 保留**：增量事件通道（大脑实时判断辅助），事件加工后返回（thought 归并/摘要）
- **官方 goal 循环**：**弃用（方案 C）**——注入（send_message）无条件 stop_goal_loop（event_service.py:702 实证），与事件驱动注入天生互斥；大脑 = 普通会话纯注入驱动，结论由大脑自主判断输出 JSON（final_response 承载），judge LLM 验收不需要
- **steer（打断式运行时纠偏）**：hook 触发大脑的执行机制——注入（sendMessage run=true：运行中 supersede 打断 / 歇着唤醒）；实现为 openhands-mcp `steer_start` 命令（参考 followup.ts 形态，2026-08-14 用户拍板）；**无 resume 兜底**（普通会话无 goal loop）
- **e2e 工具面**（主 agent 观测）不变：e2e_spawn/observe/intervene/result 归属正确（e2e_result 拿大脑 final_response 转达；stop_goal 的 goalStop 对普通会话是 no-op 无害保留）
- **事件类型**：engine.stage_report / engine.output 不再由小脑产生（无结论语义）；大脑判断结果经决策流程表达

## 成功标准（design 终态验证）

- [ ] 小脑只接收单动作指令（cu_act），执行完回事件流，无自主结论
- [ ] hook 检测确定性：screen_* completed → 注入大脑；agent_thought → 不触发
- [ ] 大脑 = 普通会话纯注入驱动：注入唤醒决策 → cu_act 下发 → 循环闭环（无 goal loop）
- [ ] 事件加工生效（thought 归并 + tool_call 摘要）
- [ ] cu_trace 全量回溯（游标 + 类型过滤）
- [ ] steer_start 命令可用：注入即唤醒（运行中打断 / 歇着唤醒），返回 {injected, status}
- [ ] 结论：大脑自主判断输出 JSON（errHits 非空 = 完成），e2e_result 从 final_response 解析
- [ ] 端到端复测（pit88 场景）通过
