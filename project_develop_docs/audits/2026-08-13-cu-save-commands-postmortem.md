# Postmortem：plan 40 cu_save_* 复盘命令（独立 stdio MCP）

> 创建日期: 2026-08-13 05:35
> 场景: plan 40 完成复盘——实现/审查处置闭环
> 关联 plan: `project_develop_docs/plans/40-cu-save-commands.md`
> 成对审查: `2026-08-13-cu-save-commands-review.md`

## 本轮结论

- 实现（brain-save-mcp.ts + test + service-manager 接线）验收 1-4、6 全勾；审查 1 🔴 + 7 🟡 处置
- 验收 5（cu_review 移除 + review skill 建立）**待 plan 收尾**（见下）

## 过程记录

### 决策链（用户拍板）

1. plan 38 沙箱门控废弃（ACP 审批时点拿不到命令）→ 大脑文件写改工具面限制
2. "路径是写死到命令里面 只能调有限的命令"（命令内固定路径，非通用 cu_file_*）
3. "大脑有自己的 stdio mcp 啊 brain-link 是控制小脑的 为什么要写在 brain-link 里面"（**职责域分离**——cu_save_* 独立 stdio MCP，不进 brain-link）
4. 命名 cu_save_*；cu_review 封装为 review skill

### 关键设计（wrap-before-exposing 规范应用）

- 三个写死路径命令（workflow v 递增 / pitfall 追加 / audit 覆盖+日期）
- goalKey 非路径仅路由（字符校验 + resolve 落点校验纵深防御）
- 独立 stdio MCP（壳为大脑会话 spawn，进程随会话生灭）——OH_BRAIN_MCP_CONFIG 加 stdio 条目
- 测试 Resolve SUT（生产入口 + goalMemoryRoot 注入 + stdio PairIO）

## 坑记录

### 坑 87：只改 plan 不写 README → 集成测试反复小修小补（2026-08-13）

- **模块**：全项目（文档纪律）
- **输入/输出问题**：plan 40 只改 plan 文档，模块 README 缺领域设计/端点/接线 → coder/集成测试读 README 改不对，反复试错
- **根因**：模块 README 未含"领域设计（placement tree）/暴露端点白名单/模块间接线"——领域知识不完整
- **修复**：openhands-tools + openhands-client README 补三节（placement tree / 端点白名单 / 接线）；develop-workflow 固化「模块 README — 领域设计/端点/接线必写」规范
- **预防**：develop-workflow 文档纪律（🔒 靠自觉 + 参考实例）

### 坑 88：职责域错位——cu_save_* 塞进 brain-link（2026-08-13）

- **模块**：openhands-tools
- **输入/输出问题**：初版设计把"大脑写自己 workspace 文件"（cu_save_*）塞进 brain-link（控制小脑工具面）——职责域不同（跨会话控制 vs 本地文件操作）
- **根因**：只按"都是 cu_* 前缀"归类，没按语义职责域分
- **修复**：用户指正后独立 stdio MCP（brain-save-mcp.ts）——brain-link 不改动
- **预防**：README placement tree 明确 serves/exposes 职责（谁用我/我暴露什么）；新增能力先问"职责域是否一致"

## 验收核对

- [x] 1-4（三命令写死路径 + 无 path 参数 schema）——单测断言
- [x] 5. cu_review 移除 + review skill 建立——**2026-08-13 收尾完成**（brain-link 删 cu_review + 新建 `.agents/skills/review/SKILL.md` + e2e-mcp/computer-use 指令模板改 cu_save_* + 文档同步）
- [x] 6. verify --strict 全绿

## 下一步

- ~~plan 收尾（验收 5）~~ ✅ 2026-08-13 已完成——cu_review 从 brain-link 移除 + review skill 建立 + 指令模板/文档同步，plan 40 状态改已完成
- 提交（用户确认）——2026-08-13 用户已确认"提交 收尾"
