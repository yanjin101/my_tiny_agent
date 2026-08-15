# Design: e2e-spawn-dual-mode — e2e_spawn 双模式设计

> 创建日期: 2026-08-15 09:45
> 场景: 落地 spec `e2e-spawn-dual-mode`——e2e_spawn 加 mode 参数（reuse 默认 / new 强制新建），new 模式用 per-spawn 唯一 stateDir（方案 2，用户拍板）。坑 100 根治。
> 关联 spec: `project_develop_docs/specs/computer-use/e2e-spawn-dual-mode.md`
> 关联 plan: `project_develop_docs/plans/63-e2e-spawn-dual-mode.md`

## 设计目标

1. e2e_spawn 支持两种模式：reuse（默认现状）/ new（干净上下文）
2. new 模式 = per-spawn 唯一 stateDir → StateStore 天然空 → sessionNew
3. 不破坏：brain-session.json 共享路径 / brainClients Map / observe/intervene/result 定位

## Spawn 流程对比（mermaid）

```mermaid
flowchart TD
    A[e2e_spawn {goal, acceptance, mode}] --> B{mode === 'new'?}
    B -->|否 默认 reuse| C[brainStateDirReuse 固定目录]
    B -->|是| D[brainStateDirNew 唯一目录<br/>时间戳+随机后缀]
    C --> E[createOpenHandsClient dir=固定]
    D --> F[createOpenHandsClient dir=唯一]
    E --> G[StateStore 读旧 engine.state<br/>有 session_id]
    F --> H[StateStore 读空目录<br/>无 session_id]
    G --> I[run 复用: sessionPrompt 旧会话]
    H --> J[run 新建: sessionNew]
    I --> K[返回旧 session_id<br/>上下文污染]
    J --> L[返回新 session_id<br/>干净上下文]
    K --> M[persistBrainSession 写共享文件]
    L --> M
    M --> N[brainClients.set 新 session_id]
```

## 关键实现点

### 1. mode 参数（e2e-mcp.ts TOOLS + handleCall）

```typescript
// schema（spec §接口定义）：mode 枚举 ["reuse", "new"]，缺省 "reuse"
// handleCall e2e_spawn case：
const mode = args.mode === "new" ? "new" : "reuse";
const stateDir = mode === "new" ? brainStateDirNew() : brainStateDirReuse();
```

### 2. brainStateDir 双实现

```typescript
/** 随机后缀（node:crypto randomUUID 短取或自定义） */
function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

/** reuse：固定目录（现状——StateStore 恢复旧 session_id 复用） */
function brainStateDirReuse(): string {
  return `${resolveStateDir()}/e2e-mcp-brain`;
}

/** new：每次唯一目录（StateStore 天然空 → sessionNew 新建） */
function brainStateDirNew(): string {
  return `${resolveStateDir()}/e2e-mcp-brain/${Date.now().toString(36)}-${randomSuffix()}`;
}
```

### 3. createBrainClient 带 stateDir

```typescript
/** 创建大脑会话 client（stateDir 由调用方传——reuse 固定 / new 唯一） */
function createBrainClient(workDir: string, stateDir?: string): OpenHandsClient {
  return createOpenHandsClient({
    dir: stateDir ?? brainStateDirReuse(),
    transport: makeBrainTransport(workDir, ENV.brainMcpConfig),
  });
}
```

### 4. persistBrainSession 共享路径不变

```typescript
// 仍写 `${resolveStateDir()}/brain-session.json`（brain-link hook 固定读）
// 唯一化的是 client 的 stateDir（engine.state 所在目录），共享文件位置不动
```

### 5. brainClients Map 语义

```typescript
// Map keyed by session_id（现状不变）——new 模式 spawn 返回新 id，Map set 新 client
// 旧 client（reuse 模式）条目保留（Map 允许——observe 传回旧 id 仍可查；或 design 选清理）
// 决策：保留（简单 + 追溯），observe/intervene/result 用返回的 id 定位
```

### 6. e2e_spawn case 改动

```typescript
case "e2e_spawn": {
  const goal = String(args.goal ?? "");
  const acceptance = String(args.acceptance ?? "");
  if (goal.length === 0 || acceptance.length === 0) throw ...;
  const mode = args.mode === "new" ? "new" : "reuse";
  const stateDir = mode === "new" ? brainStateDirNew() : brainStateDirReuse();
  const client = createBrainClient(workDir, stateDir);
  const instruction = ...（不变）
  const result = await client.run({ instruction, sessionMode: "default" });
  const sessionId = ...（不变）
  brainClients.set(sessionId, client);
  persistBrainSession(resolveStateDir(), sessionId); // 共享路径不变
  return { session_id: sessionId, instruction_ok: ... };
}
```

## 测试设计

- **brainStateDirNew 唯一性**：两次调用目录不同（时间戳不同）
- **brainStateDirReuse 固定**：两次调用相同
- **mode 路由**：mode:"new" → 用 new 目录；缺省/reuse → 固定目录
- **new 模式 sessionNew**：mock transport 断言 client.run 时 state 无 session_id → sessionNew 被调（非 sessionPrompt 复用）
- **persistBrainSession 共享路径**：写 `{stateDir}/brain-session.json`（断言路径不含唯一后缀）

## 风险与对策

- **new 模式每次会话重建贵**（重发 system prompt + 上下文从头）：对策 = mode 显式选择，默认 reuse（省成本）；e2e 验证用 new
- **旧会话泄漏**（new 后旧 139998f3 残留）：对策 = 保留（追溯）+ 可选清理（另议）
- **brainClients Map 条目累积**（每次 new 加一条）：对策 = 保留（Map 小规模）+ 可选清理（另议）
- **时间戳碰撞**（同 ms 两次 spawn）：对策 = 时间戳 + 随机后缀双保险

## 实施落点

- `src/openhands-tools/e2e-mcp.ts`：TOOLS schema 加 mode + brainStateDirNew/Reuse + createBrainClient 带 stateDir + e2e_spawn case 路由
- 测试：e2e-mcp.test.ts（唯一性/固定性/mode 路由/sessionNew 断言/共享路径）

## Red lines

1. brain-session.json 共享路径不变（brain-link 依赖）
2. brainClients Map 按 session_id keyed 不变
3. reuse 模式（缺省）行为零变化
4. 零新依赖；module-boundaries 通过
5. 不改 brain-link / screen-mcp / screen-tools / brain-save
