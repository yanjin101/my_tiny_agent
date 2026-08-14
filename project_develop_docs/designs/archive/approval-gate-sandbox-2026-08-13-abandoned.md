# approval-gate 沙箱门控设计

> 归档日期: 2026-08-15（plan 38 沙箱机制废弃——2026-08-13 用户拍板"不搞沙箱机制，太重了，通过限制工具面实现"；大脑文件写改由 plan 40 cu_save_* 工具面承接，见 `specs/modules/approval-gate.md`「方向重定向」节）
> 创建日期: 2026-08-13 03:30
> 场景: 大脑自治闭环需要读写自身 workspace 文件（复盘迭代），当前 Bash 无条件 reject（plan 35）——扩展为**沙箱门控**（只放行 workspace 内文件读写，其他全 reject）。底座功能（用户拍板：先做好沙箱，再研究先验知识 API）。
> 关联 spec: `project_develop_docs/specs/modules/approval-gate.md`（沙箱门控登记）
> 关联 plan: `project_develop_docs/plans/38-sandbox-bash-gate.md`

## 目标终态

- 大脑（kimi acp 会话）的 Bash 门控从"无条件 reject"改为**沙箱判定**：只允许"对自身 workspace（项目根）内文件读写"的 bash 命令，其他（workspace 外路径/非文件操作/无法解析）全 reject
- `decideBashSandbox(command, workspaceRoot)` 纯函数（确定性工程——文件操作白名单 + 路径检查 + fail-closed），TS 与 Python patch 双端同步
- 大脑获得受控的文件操作能力（写 workflow/坑记录/审计——复盘迭代底座），物理隔离防越权

## 架构

```mermaid
graph TD
    subgraph "kimi acp（大脑）"
        B[Bash 工具<br/>cd workspace && command]
    end

    subgraph "agent-server 进程（壳）"
        RP[request_permission 回调<br/>_OpenHandsACPBridge]
        PATCH[approval-gate patch<br/>_decide（Python）]
    end

    subgraph "消费层（本项目）"
        TS[decideApprovalGate<br/>decideBashSandbox（TS）]
        GEN[approvalGatePatchCode<br/>生成 Python patch]
        ENV[workspaceRoot<br/>env 注入 OH_PROJECT_ROOT]
    end

    B -->|bash 命令| RP
    RP -->|tool_call| PATCH
    PATCH -->|同源判定| TS
    TS -->|decideBashSandbox<br/>文件白名单+路径检查| ENV
    PATCH -->|approve/reject| RP
    RP -->|approve: 执行 / reject: 拒绝| B
```

## 类型定义（先于实现）

```ts
/** Bash 沙箱判定（纯函数）：只放行 workspace 内文件读写，其他 reject（fail-closed） */
export function decideBashSandbox(
  command: string,
  workspaceRoot: string,
): { action: "approve" } | { action: "reject"; reason: string };

/** 文件操作命令白名单（命令名——bash 子命令首词） */
export const BASH_FILE_OPS = [
  "echo", "printf", "cat", "tee", "touch", "mkdir", "mv", "cp", "rm",
  "ls", "head", "tail", "wc", "grep", "sed", "find", "chmod", "chown",
] as const;

/** 危险命令黑名单（绝对禁止——即使路径在 workspace 内） */
export const BASH_DANGEROUS = ["mkfs", "format", "shutdown", "reboot", "dd"] as const;

/** 沙箱判定选项（workspaceRoot 注入 + 白名单可配——测试注入） */
export interface BashSandboxOptions {
  workspaceRoot: string;
  fileOps?: readonly string[];
  dangerous?: readonly string[];
}
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| decideBashSandbox：命令分类 + 路径检查 + fail-closed | 不做命令语义执行（bash 由 kimi 执行） |
| approval-gate 双端同步（TS 判定 + Python patch） | 不改 openhands-sdk 源码（monkey-patch） |
| workspaceRoot env 注入 | 不做沙箱文件系统（真实 workspace 目录） |

依赖：approval-gate → env（workspaceRoot）；service-manager（wrapper 生成 patch 时注入 workspaceRoot）。

## 关键流程

```mermaid
sequenceDiagram
    participant B as 大脑（kimi）
    participant RP as 壳 request_permission
    participant D as decideBashSandbox
    participant W as workspace

    B->>RP: bash 命令（cd workspace && command）
    RP->>D: tool_call（title/raw_input → command）
    D->>D: 拆分子命令（and/or/pipe）→ 逐段：命令名在文件白名单？
    D->>D: 提取路径 token → resolve → workspace 前缀？
    alt 全满足（沙箱内文件读写）
        D-->>RP: approve
        RP-->>B: 执行
    else 任一不满足/无法解析/危险命令
        D-->>RP: reject（fail-closed）
        RP-->>B: 拒绝（cancelled）
    end
    B->>W: 读写 workspace 内文件（复盘迭代）
```

## 设计原则

- **确定性工程**：文件操作白名单 + 路径 workspace 检查 = 程序化强制（不靠 LLM 自觉）；fail-closed（无法解析 reject——安全底座）
- **最小放行**：只放行"workspace 内文件读写"（大脑复盘迭代刚需），其他全 reject（不开放网络/系统/任意命令）
- **双端同步**：TS decideApprovalGate（判定源）+ Python patch _decide（执行端）——同源逻辑（生成时内嵌判定）
- **kimi 前提**（源码取证）：bash 默认 cwd = workspace（`cd <cwd> && command`）——相对路径默认在沙箱内
