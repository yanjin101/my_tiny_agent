# Postmortem：plan 33 e2e-mcp 服务托管（约束 2）

> 创建日期: 2026-08-12 11:30
> 场景: plan 33（约束 2：主 agent 挂载 e2e MCP——e2e-mcp 服务托管 + 项目级 mcp.json）全流程复盘
> 关联: 审查报告 `audits/2026-08-12-e2e-mcp-service-review.md`（成对）

## 过程回顾

1. **三件套**：spec「落地登记」节 + design「e2e-mcp 服务定义」节 + plan 33（用户拍板主 agent = kimi code + 严格对齐原项目）
2. **委托 coder**（agent-115）：service-manager e2e-mcp def + mcp.json + 测试 + README ORPHAN_PATTERNS 节
3. **主 agent 验收**：git diff 审查（含 coder 3 决策点：.gitignore 例外 / ORPHAN_PATTERNS 精确化 / 白名单 warning）+ verify + 集成验证全过
4. **对抗式审查**（agent-116）：通过（无 🔴），4 🟡 处置 + 若干 💭 登记
5. **回归**：service 40/40 + verify --strict 全绿

## 关键决策与坑

### 决策 1：约束 2 只托管观测通道，不注入 OH_BRAIN_MCP_CONFIG

- 原项目 env 注入 `brain-control`（旧命名）——本项目术语表禁用，且约束 1（大脑挂 brain-link）是独立事项
- **决策**：约束 2 只注入 OH_BASE_URL + OH_PROJECT_ROOT（e2e_spawn 连壳必需），OH_BRAIN_MCP_CONFIG 留给约束 1
- 审查确认三处声明一致（plan/design/spec）

### 决策 2：ORPHAN_PATTERNS 用 `e2e-mcp\.ts`（精确化）

- 命令行实际含 `src/openhands-tools/e2e-mcp.ts`——用 `.ts` 后缀防 `rg e2e-mcp`/`git diff e2e-mcp` 误伤（对齐 `idle-watchdog\.ts` 先例）
- 审查确认：全仓 grep 无 stdio 形态 spawn e2e-mcp，无误杀面

### 决策 3：.gitignore 例外放行 mcp.json

- 项目级 mcp.json 必须入库（用户拍板 git 追踪）——`.kimi-code/*` + `!.kimi-code/mcp.json`（父目录未被排除，否定合法）
- 审查确认：用户级 ~/.kimi-code/ 含凭证（gh_*.json）——项目级全忽略仅放行 mcp.json 决策正确

## 报错/审查根因分析

### 根因 1：文档与代码不同步（🟡-1/2/3）

- 3 处注释/文档过期（AGENTS.md 结构树 / service-manager 内联注释 / 测试注释"常驻 3 服务"）
- **根因**：新增服务是"横切变更"——PORTS/defs/ORPHAN/注释/README/AGENTS.md 多处要同步，coder 漏了非关键位置
- **教训**：新增服务的 checklist 要包含"全文搜索旧服务列表"（如 grep 8123/常驻 N 服务/不注册）

### 根因 2：mcp.json 与 PORTS 无双向一致性（🟡-4）

- mcp.json URL 硬编码 8126，PORTS.e2eMcp 在 TS——改端口时 mcp.json 静默漂移
- **教训**：配置文件与代码常量的一致性靠测试断言（不是靠记得）

## 坑与预防分流

| 坑 | 预防（分流） | 去向 |
|----|-------------|------|
| 新增服务漏同步注释/文档（3 处） | 📖 checklist：新增服务 grep 全文旧服务列表（🟡-1/2/3 处置） | 📖 后续登记 develop-workflow |
| 配置文件与常量漂移 | 🔒 已修：测试断言 mcp.json url 含 PORTS.e2eMcp（🟡-4） | ✅ 代码测试 |

## 遗留（登记为已知边界）

- e2e_spawn 的 brain-link 工具面缺失（约束 1 前）：当前大脑会话无 cu_* 工具，goal 闭环指令无法真正闭环——约束 1 落地后解决
- kimi code 客户端侧挂载生效：集成测试时确认主 agent 会话可见 e2e_* 4 工具
- service README B1 决策注存量过期（brain-dashboard 时就已不准确）：顺手修可选
