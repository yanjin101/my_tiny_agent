# Instance Workflow: e2e-yolo-recall-computer-use — 大脑自主闭环 + 新能力端到端验证

> 创建日期: 2026-08-15 06:48
> 场景: 端到端 goal 闭环验证（e2e-verify-workflow 模板实例）——用户给 goal，大脑（被管 agent）用 cu_* 驱动小脑逐动作执行 + 官方 goal 循环裁判 + errHits 确定性验收。本次叠加验证 **plan 59 YOLO screen_icons + plan 60 cu_recall**（新能力在真实闭环被大脑实际使用）。
> 模板: `e2e-verify-workflow`（四契约）+ 判据表（结果正确性，独立第三方证据）

## Goal（用户给，零操作起点）

> goal: computer use 端到端验证——搭好三分屏，用 VS Code 打开项目文件 `project_develop_docs/designs/archive/cordis-host.md`，**触发 mermaid 渲染（VS Code 预览/渲染），确认 mermaid 渲染报错**（哪个图、渲染器报什么错），把渲染报错情况记录到结论（errHits）。
>
> **三分屏布局（必须就位后才进入任务闭环）**：屏 1 kimi 终端（主 agent 用户控制面，左）；屏 2 brain-dashboard 观测页（8124，**中间可观测面**——大脑/小脑执行过程用户要能实时看到）；屏 3 VS Code 操作面（**右半区**，x 偏右归一化 x≈0.6-0.9，不要放左侧或居中）。三屏位置要明显区分：观测页在中间，操作面在右。
>
> 附加引导（新能力验证）：决策前可用 cu_recall 召回坑记录（如输入法/坐标语义坑）；感知图标/图形元素可用 screen_icons（YOLO 检测）。**小脑 = 纯执行器单动作，结论只在大脑侧。**
>
> **路径输入纪律（前次踩坑的针对性判据）**：Quick Open 输入路径前，先用 cu_input_method / cu_observe 检测当前输入法——**必须是英文**；若是中文，先切换英文（hotkey 切换）再输入，切换后**再次检测确认**（防鼠标挡图标/切换失败误判）。输入完成后用窗口标题/标签感知确认文件确实打开，不要凭"输入了回车"就认为成功。

## Ground truth（独立事实，VS Code 渲染器可复现）

```
cordis-host.md 共 2 个 mermaid 块：
❌ 图 1（L17-38，graph TD）：语法错误——L19 孤立数字 `19`（subgraph 内多行纯数字，非法节点）
   → VS Code mermaid 渲染器（Markdown Preview Mermaid Support 等）渲染该块时报 Parse error，不渲染图
✅ 图 2（L81 起）：通过（渲染器正常出图）
```

**验收判据（结果正确性，独立核对）**：

| # | 判据 | 独立验证方式（vs ground truth） |
|---|------|-------------------------------|
| 1 | final_response 判定"VS Code 渲染 mermaid 报错"（图 1 渲染失败） | 与 ground truth（图 1 语法错误 → 渲染报错）一致 |
| 2 | 报错定位正确（图 1 / L19 附近 / Parse error 提示） | 与 ground truth（L19 孤立数字非法）一致 |
| 3 | 结论有证据支撑 | 大脑说明依据（小脑感知到渲染预览报错内容/图 1 未出图）与真实执行方式对得上 |
| 4 | errHits 非空（机制证据，仅参考不作验收） | e2e_result 返回 err_hits_parsed=true |
| 5 | **路径输入前确认英文输入法**（针对性判据） | 事件流出现 cu_input_method/cu_observe 检测输入法 → 中文时切换 → 切换后复检；无"中文状态直接输入路径"动作 |
| 6 | **打开文件有确认动作**（针对性判据） | 事件流出现窗口标题/标签感知确认文件打开（非"输完回车即成功"） |

**观察项（不判死，记录实际使用）**：
- 事件流出现 `cu_recall` 调用（记忆召回被实际使用）
- 事件流出现 `screen_icons` / `cu_observe` 调用（新感知通道被实际使用）
- 大脑用小脑感知结果做决策（非盲猜）

## 执行纪律（四契约，违反即失败）

| 契约 | 判据 |
|------|------|
| 用户零操作 | 用户消息数 = 1（goal），之后不操作 |
| 主 agent 零执行指令 | 全程只 e2e_* 工具（spawn/observe/result），不 curl 打 API、不读 jsonl、不干预 |
| 大脑自主闭环 | 后台 observe：事件流出现工具调用链（cu_act 下发 → 小脑完成 → hook 注入 → 再决策），非空转 |
| 主 agent 只转达 | e2e_result 原样转达 final_response + errHits；独立核对 vs ground truth（Step 5 允许——验收判据的独立验证，非替大脑执行） |

## 执行步骤（主 agent 只做这些）

1. 服务就绪确认（已做：7 服务全起，agent-server 8000 就绪）
2. `e2e_spawn { goal, acceptance }` → 拿会话 id（唯一动手步骤）
3. **观测 = CronCreate 定时唤醒**（pit82：禁止后台子 agent 轮询/bash sleep 轮询）——fire 时主 agent 调 `e2e_observe` 看进度 → 转达用户 → 不判停滞不介入
4. 会话 finished（或用户叫停）→ `e2e_result` 收结论 + errHits
5. **结果验收**：核对 final_response vs ground truth（VS Code 渲染报错判定 + 定位一致 = 通过）
6. 观察项记录（cu_recall/screen_icons 使用情况——从事件流判断，通过 e2e_events）

## 前置条件（环境事实）

- 服务：7 服务全起（screen-tools 8123 / openhands-mcp 8130 / brain-dashboard 8124 / e2e-mcp 8126 / brain-link 8125 / agent-server 8000 / idle-watchdog）
- 环境：SERVICE_AGENT_SERVER_PY + SERVICE_AGENT_SERVER_CWD 已注入
- **坑 100**：e2e_spawn 复用旧会话（139998f3 复用 3 次）——新 goal 注入旧上下文。本次观察：若会话 id 仍是 139998f3，记录但不强制打断（影响判据 1-3 判断时注意上下文污染）
- 集成测试已全绿（yolo-recall-integration 10/10，screen_icons + cu_recall 链路通）——本次 e2e 叠加验证"大脑实际使用"

## 熔断

- 重复踩坑 ≥10 次 或 耗时 ≥5 分钟未突破 → 退出进审计（落盘坑 + 复盘 + 闭坑分流）
- 验收失败（结果不一致）→ 退出测试 → bug-fix-workflow
