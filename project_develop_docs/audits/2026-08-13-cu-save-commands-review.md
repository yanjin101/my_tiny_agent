# 审查报告：plan 40 cu_save_* 复盘命令（独立 stdio MCP）

> 创建日期: 2026-08-13 05:30
> 场景: 对抗式审查（new 实例 agent-145）——plan 40 实现审查（brain-save-mcp.ts / test / service-manager 接线 / run-all 注册）
> 审查对象: 大脑文件写能力命令化（wrap-before-exposing：命令内写死路径，零逃逸面）
> 关联 plan: `project_develop_docs/plans/40-cu-save-commands.md`

## 审查结论

实现正确（零逃逸面/命令语义/测试质量/接线均验证）；**1 🔴（spec 失真）已修** + 7 🟡 处置（3 项代码类顺手修，2 项文档类同步，2 项设计确认落盘）。

## 🔴 必须修（1 项，已处置）

### 🔴 1. spec 88-92 行失真（cu_save_* 错列 brain-link + cu_review"已封装"超前）

- **证据**：spec `openhands-tools.md:88-92` 把 cu_save_* 列在 brain-link 工具清单——与 plan 40 用户指正"不进 brain-link"（plans/designs/README 多处）直接矛盾；且"cu_review 已封装为 review skill"超前（实际仍在 brain-link 注册，brain-link.ts:103）。
- **处置**：spec 接口清单改为独立段（brain-save-mcp 独立 stdio MCP）+ cu_review 措辞"待封装"；README 68 行同步"待封装 + plan 收尾前大脑仍有 cu_review 通用 path 写入口"。

## 🟡 建议（7 项，处置）

1. **🟡-2 系统级"大脑只能写三个固定文件"论断在 cu_review 移除前不成立** → 落盘（README 已注明"plan 收尾前仍有 cu_review 通用 path 写入口"；cu_review 移除 = plan 40 验收标准 5，收尾处置）
2. **🟡-3 approval-gate.ts 8 处 cu_file_* 旧方案名** → 已改 cu_save_*（approval-gate.ts + test + service.test 同步；reject reason 不再误导大脑找不存在的工具）
3. **🟡-4 service-manager cu_save 条目缺 OH_PROJECT_ROOT env（cwd 单保险）** → 已加 `env: { OH_PROJECT_ROOT: env.projectRoot }` 双保险（防 cwd 被外部实现忽略致落盘错位）
4. **🟡-5 service.test.ts 未断言 cu_save 条目** → 已补（args 含 brain-save-mcp.ts + cwd + env OH_PROJECT_ROOT 断言，防接线退化）
5. **🟡-6 登记缺口** → 已补 AGENTS.md 结构树（openhands-tools 行 + service 行 plan 38 描述修正）+ agent.md 接口规范（cu_save_* 挂载点 + 职责域分离注记）
6. **🟡-7 符号链接/保留字符/并发边际** → 落盘（实践不可达：大脑无 Bash + 只写文本内容；对齐既有 resolve 模式；单会话串行）
7. **🟡-8 ORPHAN_PATTERNS 未加 brain-save-mcp** → 确认合理（随会话生灭不归 service，加了反而误杀；coder 决策点记录）

## ✅ 通过项

1. **零逃逸面**：inputSchema 只有 content + goalKey 无 path；goalKey 校验覆盖空/分隔符/`..`/绝对路径；resolve 落点校验 sep 锚定；content 不参与路径拼接
2. **命令语义**：workflow v 递增（v1→v2 保留旧版）/ pitfall 真追加 / audit 覆盖 + 日期命名——测试全断言
3. **测试质量（Resolve SUT）**：7 用例全经生产入口 `startBrainSaveMcpServer`（不 new 内部类）+ goalMemoryRoot 注入临时目录 + stdio PairIO 完整链路 + 逃逸断言"root 内零落盘 + 逃逸文件不存在"
4. **service-manager 接线**：command/args/cwd 标准 MCP stdio 字段；ORPHAN_PATTERNS 不加合理；无端口正确
5. **brain-link.ts 未改动**（职责域分离）
6. **回归**：run-all 双段注册格式对齐；service.test 50 + brain-save 7 + 全量绿；approval-gate 未受 plan 40 影响

## 验证证据

- `npm run verify -- --strict`：全绿（2026-08-13，审查处置后）
- brain-save-mcp.test.ts：7 通过；service.test.ts：50 通过
