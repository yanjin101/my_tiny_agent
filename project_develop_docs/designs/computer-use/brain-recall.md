# Design: brain-recall — cu_recall 决策前按需召回

> 创建日期: 2026-08-15 07:40
> 场景: spec `project_develop_docs/specs/computer-use/brain-recall.md` 的终态设计——大脑记忆读写闭环补全（cu_save_* 写 + cu_recall 读）。
> 关联 spec: `project_develop_docs/specs/computer-use/brain-recall.md`

## 目标终态

大脑工具面（brain-save MCP）= 4 工具：cu_save_workflow/cu_save_pitfall/cu_save_audit（写复盘三写点）+ **cu_recall**（读自己的记忆，决策前按需召回）。大脑决策前调 cu_recall 查坑记录/工作流——"把写的经验变成能按需用的知识"，不再重复踩坑（复测实证：输入法/路径坑踩多次）。

## 架构

```mermaid
flowchart LR
    B[大脑会话<br/>kimi acp] -->|cu_recall {goalKey?, keywords?}| S[brain-save MCP<br/>stdio 随会话]
    S -->|读 goalKey/pitfalls.md<br/>+ workflow-*.md| G[(goal_memory/)]
    S -->|keywords 子串筛选| F[includes 匹配]
    F -->|hits 拼接| B
```

**关键**：cu_recall 与 cu_save_* 同面（brain-save MCP）——读写同域，语义"大脑操作自己的记忆"。读 + 子串筛选纯确定性（零 LLM）。

## 数据流（cu_recall，时序）

```mermaid
sequenceDiagram
    participant B as 大脑
    participant S as brain-save MCP
    participant G as goal_memory/

    B->>S: cu_recall {goalKey: "e2e-x", keywords: ["输入法", "路径"]}
    S->>G: 读 e2e-x/pitfalls.md + workflow-*.md
    G-->>S: 文件内容
    S->>S: keywords 子串筛选（includes——任一命中保留）
    S-->>B: { ok, hits: [{source, goalKey, content}], count }
    B->>B: 基于召回的经验决策（避免重复踩坑）
```

## 类型定义（先类型后实现）

### brain-save-mcp.ts（+cu_recall 工具）

```typescript
// 新增工具定义（TOOLS 数组第 4 项）
{
  name: "cu_recall",
  description: "读取自己的记忆（决策前按需召回——补读写闭环）：读 {goalMemoryRoot}/{goalKey}/pitfalls.md + workflow-*.md，按 keywords 子串筛选（简单 includes，不引 RAG）。参数：goalKey（可选——指定读该 goal 记忆；不指定读全部 goal 的 pitfalls 跨 goal 经验）、keywords（可选字符串数组——子串匹配，无 = 返回全部）。返回 {ok, hits: [{source, goalKey, content}], count}。",
  inputSchema: {
    type: "object",
    properties: {
      goalKey: { type: "string", description: "goal 主题路由 key（可选——指定读该 goal 记忆）" },
      keywords: { type: "array", items: { type: "string" }, description: "筛选关键词（可选——子串匹配，无 = 返回全部）" },
    },
  },
}

// 实现（handleCall 加 case）
async function recallMemory(goalMemoryRoot: string, goalKey?: string, keywords?: string[]): Promise<Record<string, unknown>> {
  // ① 确定读取范围：goalKey 指定 → {root}/{goalKey}/ 读 pitfalls + workflow-*；不指定 → 遍历 {root}/*/pitfalls.md
  // ② 读文件（joinSafe 防穿越）
  // ③ keywords 子串筛选（content.includes(kw)，任一命中保留）
  // ④ 拼接 hits [{source, goalKey, content}]
  // 无命中/目录不存在 → {ok:true, hits:[], count:0}
}
```

## 边界与依赖

- **依赖方向**：brain-save-mcp → node:fs（已有）——零新依赖
- **路径安全**：goalKey joinSafe（复用 cu_save_* 的路径约束——防穿越，只读 goalMemoryRoot 下）
- **只读**：cu_recall 只读不写（写仍走 cu_save_*）
- **确定性**：读 + includes（可复现）

## 实施边界（plan 落地范围）

| 文件 | 改动 |
|------|------|
| `src/openhands-tools/brain-save-mcp.ts` | TOOLS + cu_recall（第 4 工具）+ handleCall case + recallMemory 实现 |
| `src/openhands-tools/brain-save-mcp.test.ts` | cu_recall 用例（指定 goalKey+keywords 筛选/无 keywords 全部/跨 goal/路径穿越拒绝/无命中空） |
| `src/openhands-tools/README.md` + `agent.md` | brain-save 工具 3→4（+cu_recall） |

> 不改：cu_save_* 写工具、brain-link、e2e-mcp、engram（P1 独立）。
