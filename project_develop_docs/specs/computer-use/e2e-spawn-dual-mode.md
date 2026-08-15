# Spec: e2e-spawn-dual-mode — e2e_spawn 双模式（reuse/new）

> 创建日期: 2026-08-15 09:42
> 场景: 坑 100 根治——e2e_spawn 复用旧会话（139998f3）导致新 goal 注入旧上下文污染（大脑跳过三分屏、执行旧 goal）。方案：e2e_spawn 加 `mode` 参数——reuse（默认现状，省 prefix cache）/ new（强制新建会话，干净上下文）。new 模式实现 = per-spawn 唯一 stateDir（方案 2，用户拍板）。

## 业务场景

主 agent 用 `e2e_spawn` 建大脑会话给 goal（端到端观测起点）。当前实现因 `brainStateDir()` 固定目录 + StateStore 磁盘恢复旧 session_id → `run()` 永远复用旧会话（坑 100）：
- 新 goal 注入进有大量旧历史的会话 → 大脑被旧上下文主导（跳过三分屏、执行旧 goal）
- 反复 spawn 返回同一个 session_id（139998f3），上下文污染累积

需要两种语义：
- **reuse**：复用既有会话（省 LLM prefix cache——wire 前缀命中；大脑带记忆）——默认现状
- **new**：每次新建会话（干净上下文——大脑只看到当前 goal，第一义务三分屏正确执行）——本次新增

## 功能范围

### 什么要做

1. **e2e_spawn 加 `mode` 参数**：`"reuse"`（默认）/ `"new"`——schema 加枚举
2. **new 模式 = per-spawn 唯一 stateDir**（方案 2，用户拍板）：每次 spawn 生成唯一目录（`{stateDir}/e2e-mcp-brain/{时间戳-随机}`）→ 新 OpenHandsClient 的 StateStore 读空目录 → state 无 session_id → `run()` 走 `sessionNew` 新建
3. **brain-session.json 共享路径保持**：`persistBrainSession`/`clearBrainSession` 仍写 `{stateDir}/brain-session.json`（brain-link hook 固定读此文件注入大脑决策请求）——只改 client 的 stateDir，不改共享文件位置
4. **observe/intervene/result 定位不变**：brainClients Map 按 session_id keyed——new 模式 spawn 返回新 session_id，Map 存新 client，observe 传回该 id 能查

### 什么不做（Out of Scope）

- **不改 brain-link / brain-save / screen-mcp / screen-tools**（共享文件路径保持，工具面零改动）
- **不做旧会话清理**（new 模式后旧会话保留在 agent-server 内供追溯；清理策略另议）
- **不改 run() 复用逻辑本身**（commands.ts 复用是正确机制——问题在 stateDir 固定导致误复用，不是复用逻辑错）
- **不改 goal 注入模板/大脑 profile**（三分屏义务已正确，问题在上下文污染）

## 约束

- **零新依赖**（时间戳/随机后缀用 node:crypto/nanoid 或 Date.now+随机）
- **brain-session.json 路径不变**（brain-link 跨服务依赖，改动即破坏注入链路）
- **brainClients Map 语义不变**（per-session keyed；new 模式后旧条目保留或清理由 design 定）
- **复用模式行为零变化**（mode 缺省 = reuse = 现状）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 问题定性 | **坑 100 = stateDir 固定导致误复用**（非复用机制错） | e2e 实证：brainStateDir() 固定目录 → StateStore 恢复旧 session_id → run() 复用（commands.ts:125-127）——注释声称"每次新建"但实现复用 | §业务场景 + §功能范围 |
| 双模式 | **e2e_spawn 加 mode 参数**（reuse 默认 / new 强制新建） | 用户："能不能e2e start有两种方式 一种是复用式 一种是new式的"——复用省 prefix cache、new 干净上下文，两语义并存 | §功能范围 1 + §接口定义 |
| new 实现 | **per-spawn 唯一 stateDir**（方案 2）——每次 spawn 唯一目录 → StateStore 天然空 → sessionNew | 用户："能不能new的方式实现方案2"——per-spawn 目录隔离，机制简单（StateStore 空即新建），天然可追溯 | §功能范围 2 + §接口定义 |
| 共享文件 | **brain-session.json 路径不变**（brain-link hook 固定读） | brain-link 跨服务经共享文件解耦（e2e-mcp 写、brain-link 读）——改路径破坏注入链路；只改 client 的 stateDir | §功能范围 3 + §约束 |
| Map 语义 | **brainClients Map 按 session_id keyed 不变** | observe/intervene/result 传回 session_id 查 client——Map 语义与 stateDir 解耦，不受目录唯一化影响 | §功能范围 4 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 接口定义

### e2e_spawn schema（e2e-mcp.ts TOOLS）

```typescript
{
  name: "e2e_spawn",
  description: "建大脑会话给 goal（观测起点）：创建 agent-server 内大脑会话（kimi acp + brain-link cu_* 工具面），注入完整闭环指令。mode='reuse'（默认）复用既有会话（省 prefix cache，大脑带记忆）；mode='new' 强制新建会话（干净上下文——新 goal 不被旧历史污染，端到端验证推荐）。参数：goal、acceptance、workDir（可选）、mode（可选：reuse/new，默认 reuse）。返回大脑会话 id。",
  inputSchema: {
    type: "object",
    properties: {
      goal: { type: "string" },
      acceptance: { type: "string" },
      workDir: { type: "string" },
      mode: { type: "string", enum: ["reuse", "new"], description: "会话模式：reuse 复用既有（默认）/ new 强制新建（干净上下文）" },
    },
    required: ["goal", "acceptance"],
  },
}
```

### brainStateDir 唯一化（e2e-mcp.ts）

```typescript
// reuse 模式：固定目录（现状）
function brainStateDirReuse(): string {
  return `${resolveStateDir()}/e2e-mcp-brain`;
}

// new 模式：每次唯一目录（时间戳 + 随机后缀）
function brainStateDirNew(): string {
  return `${resolveStateDir()}/e2e-mcp-brain/${Date.now().toString(36)}-${randomSuffix()}`;
}

// e2e_spawn case：mode === "new" → brainStateDirNew()，否则 brainStateDirReuse()
```

### persistBrainSession/clearBrainSession

```typescript
// 路径不变：仍写 `${resolveStateDir()}/brain-session.json`（共享，brain-link hook 读）
// 唯一化的是 client 的 stateDir（engine.state 所在），不是共享 brain-session.json
```

## 测试接缝（Seam）

- **e2e-mcp.test.ts**：
  - mode: "new" → brainStateDirNew() 两次调用目录不同（唯一性断言）
  - mode: "reuse"（缺省）→ brainStateDirReuse() 固定目录（行为不变）
  - spawn 调用 client.run 的 sessionNew 断言（mock transport：new 模式应走 sessionNew 非 sessionPrompt 复用）
  - persistBrainSession 仍写共享路径断言

## 成功标准

- [ ] e2e_spawn `mode: "new"` → 每次不同 session_id（新建）
- [ ] e2e_spawn `mode: "reuse"`（缺省）→ 复用现状（行为零变化）
- [ ] new 模式 per-spawn 唯一 stateDir
- [ ] brain-session.json 共享路径不变
- [ ] observe/intervene/result 按 session_id 定位正常
- [ ] npm run verify 全绿
- [ ] 端到端回归：new 模式 spawn → 新会话干净上下文 → 大脑正确执行三分屏第一义务

## 待办/开放问题

- （2026-08-15）spec 初版——旧会话清理策略待定（new 模式后旧会话保留/删除另议）
