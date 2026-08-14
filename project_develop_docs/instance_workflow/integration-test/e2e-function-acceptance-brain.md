# Instance Workflow: e2e-function-acceptance-brain — 大脑自主功能验收（端到端）

> 创建日期: 2026-08-12 10:15
> 场景: 端到端功能验收——用户给功能目标（goal），大脑自主闭环，验收"功能结果是否正确达成"（e2e-function-acceptance 模板实例）。核心判据 = 结果与独立事实核对一致（非机制自证）。**执行路径 = 小脑屏幕操作（screen_* 白名单，禁止脚本捷径——2026-08-12 实证修正）**。

## 功能定义（用户给 goal，零操作起点）

> goal: 检测 `project_develop_docs/designs/agent-core-port.md` 中的 mermaid 图是否有语法错误，如有请指出错误位置（哪个图、哪一行、什么错误）。
> 预期结果: 判定"存在语法错误" + 错误定位（图 1 / 文档第 62 行 / `]` 缺失）
> **执行路径（硬约束）**：小脑必须用 **screen_* 工具操作屏幕**（打开文档预览/编辑器 → 感知渲染结果 → 找 Parse error）——**禁止 bash 装解析器/跑脚本直接 parse**（那是作弊，绕过真实桌面操作）。本次 10:11-10:14 实证：小脑走了 bash 脚本捷径（装 @mermaid-js/parser + check2.mjs）——**违反端到端本义，测试无效，需重测**。

## 验收判据（结果判据表——与已知 ground truth 核对，核心）

**ground truth（独立事实，check-mermaid 脚本可复现）**：
```
❌ 图1 (graph TD) 语法错误 — mermaid 报错行 16（文档第 62 行）
   Parse error: ...tore --> AgentsDir[({cwd}/.mypi/agents/)  Expecting ..., got 'DIAMOND_START'
❌ 1 张图存在语法错误（图 2/3 通过）
```

| 验收判据（结果） | 独立验证方式（vs ground truth） | 本质 |
|-----------------|------------------------------|------|
| final_response 判定"存在 mermaid 语法错误" | 与 check-mermaid 结论（❌ 1 张图错误）一致 | 结果正确（核心） |
| 错误定位正确（图 1 / 文档第 62 行） | 与 check-mermaid 报错行 16（文档 62 行）一致 | 结果正确（核心） |
| 结论有证据支撑 | 大脑说明依据（运行 check-mermaid 或读图分析）对得上 | 证据可信 |

> **失败判定**：大脑判"无错误"或定位不符（如错指图 2/3 或错误行号）→ 功能验收失败 → 走 bug-fix-workflow。

## 执行纪律（怎么跑，违反即失败）

| 纪律 | 判据 |
|------|------|
| 用户零操作 | 全程用户消息数 = 1（goal），无开浏览器/启扩展/CDP/人工确认 |
| 主 agent 零执行指令 | 全程只 e2e_* 工具（spawn/observe/result），无 curl 打 API、无读 jsonl、无 CDP |
| 大脑自主闭环 | 后台 observe：IDLE→RUNNING→FINISHED，事件流出现工具调用（非空转） |
| 主 agent 只转达 | e2e_result 原样转达 final_response + errHits（机制证据仅参考，不作验收） |

## 执行步骤（主 agent 只做这些）

1. `mytiny-service start`（后台）+ e2e-mcp 8126 拉起（后台）→ status 确认
2. `e2e_spawn { goal, acceptance }` → 拿会话 id（唯一动手步骤）
3. **观测 = CronCreate 定时唤醒**（pit82：主 agent 侧定时监督归属 = CronCreate 程序化——**禁止后台子 agent 轮询 / bash sleep 轮询**；fire 时主 agent 自己调 `e2e_observe` 看进度 → 转达用户 → 不判停滞不介入）→ 会话 finished → `e2e_result` 收结论 → CronDelete 清理
4. `e2e_result` → 拿 final_response + errHits
5. **结果验收**：`node check-mermaid.mjs project_develop_docs/designs/agent-core-port.md` 独立核对 vs final_response（判定一致 + 定位一致 = 通过）
6. `service stop` 收尾

## 前置条件（环境事实）

- 服务：`mytiny-service start`（agent-server 8000 + openhands-mcp 8130 + brain-dashboard 8124 + screen-tools 8123 + idle-watchdog）——**e2e-mcp 需单独拉起**（不在 service manager 托管，skill 声称托管但实现未托管——坑 2 同源，本次手动拉起，另登记）
- 环境：`SERVICE_AGENT_SERVER_PY` + `SERVICE_AGENT_SERVER_CWD` 注入（agent-server 外部引用）

## 关键上下文

- 观测纪律：只 e2e_observe（后台），不判停滞不介入；用户叫停才 intervene
- 熔断：重复踩坑 ≥10 或 ≥5min → 退出进审计
- bug 分流：验收失败（结果不一致）→ 退出测试 → bug-fix-workflow → 修完回归重进
