# 坑 57：plan 认领机制未执行——文档/代码开工前没改状态行"进行中"

> 创建日期: 2026-08-08 04:30
> 场景: 03-openhands-locator-fix 开发中，spec/design/plan 三件套全部定稿 + baseline 登记后，plan 状态行仍是"待实施"——直到用户追问"有 plan tracker 机制吗 有使用吗"才被发现。

### 现象
- **模块**：开发流程（develop-workflow skill §Plan 推进）+ 本项目 plans/ 管理
- **输入**：03-openhands-locator-fix 开工（探索 → 文档定稿 → 决策树讨论，跨多轮会话）
- **输出问题**：plan 状态行停留"待实施"，实际已实施大量工作（文档三件套 + baseline 登记）——**违反认领机制**（plans/README §Plan 推进：开工前先认领，状态行改"进行中"）
- **根因**：认领机制**写在 develop-workflow skill §58-61（按需加载）与 plans/README §75（ticket 机制）**，但**不在 AGENTS.md 硬规则表**（每次会话必读）——长会话中 skill 纪律被稀释，执行时跳过了认领步骤
- **修复**：03-plan 状态行改"进行中"（补认领）；AGENTS.md 硬规则表新增 📖 条目"开发流程开工前先认领 plan"（引 plans/README ticket 机制）
- **预防**：
  - **分流去向：📖 AGENTS.md 硬规则**（高频热路径规则，每次会话开头必读）——认领是状态行修改，无法静态检查（check 不知道"该认领时没认领"），不能进 check，靠硬规则自觉
  - 本坑记录 = 案例留档（追溯）

### 教训
- 机制在"按需加载的 skill"里 ≠ agent 会执行——长会话中 skill 纪律会被稀释，**高频约束必须进每次必读的 AGENTS.md**
- 开工前自检：plan 状态行是"进行中"吗？不是 → 先认领再动手（写文档也算实施）
