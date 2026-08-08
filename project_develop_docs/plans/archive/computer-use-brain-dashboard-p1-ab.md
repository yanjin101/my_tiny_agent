# Plan: 大脑观测面板（computer-use-brain-dashboard）

> 创建日期: 2026-08-06 03:19
> 场景: 按 spec `specs/computer-use/brain-dashboard.md` + design `designs/computer-use/brain-dashboard.md` 实施——三页面布局的大脑实时观测网页，消费壳 API + brain-events 端点。

## 阶段 0：前置确认（主 agent）

- [ ] 确认壳（openhands-sdk）可改动边界：`brain_events.py` 独立模块 + 配置开关（OH_BRAIN_LOG_DIR）
- [ ] 确认静态目录方案：观测页放哪（壳 static/ 目录 vs 独立目录 + OH_STATIC_FILES_PATH 指向）

## 阶段 1：壳加 `GET /api/brain-events` 端点（openhands-sdk 外部项目，最小化）

**文件**（`D:/learn/agent/openhands-sdk/openhands-agent-server/openhands/agent_server/`）：
- [ ] 新建 `brain_events.py`：FastAPI router，`GET /api/brain-events?after=<int>`
  - [ ] 配置：`OH_BRAIN_LOG_DIR` 环境变量（空 = 端点禁用返回 404）
  - [ ] 找最新 `brain-closure-*.log`（目录扫描，按 mtime）
  - [ ] 从 `after` 行号游标读增量行
  - [ ] 行过滤解析：`[HH:MM:SS] [类型] 内容` → `{ts, type, content}`（类型白名单：已就绪/进度/观察/动作/沉淀/收尾/其他；跳过空行）
  - [ ] 返回 `{"file", "events", "next_after"}`
  - [ ] 只读 `brain-closure-*.log` 模式（不做通用文件读取）
- [ ] `api.py` 注册 router（条件注册：仅 OH_BRAIN_LOG_DIR 设置时）
- [ ] 壳启动回归验证：无 OH_BRAIN_LOG_DIR 启动 → 端点 404、壳正常（原功能无影响）

**验证**：`curl "http://127.0.0.1:8000/api/brain-events"`（无配置 404）；设 OH_BRAIN_LOG_DIR 后返回过滤 JSON。

## 阶段 2：观测页（brain-dashboard.html/.js/.css）

**文件**（放壳静态目录，如 `D:/learn/agent/openhands-sdk/scripts/agent_server_ui/static/` 或独立 `brain-dashboard/`）：
- [ ] `brain-dashboard.html`：顶部状态区 + 左面板（小脑执行）+ 右面板（大脑思考）
- [ ] `brain-dashboard.js`：
  - [ ] 会话选择器（REST `/conversations/search`，默认最新）
  - [ ] WS 连接 `/sockets/events/{id}` + 事件解析渲染（state_update/agent_message_chunk/observation/tool_call → 面板行 + 着色）
  - [ ] 历史加载（`/conversations/{id}/events/search?limit=100`）
  - [ ] brain-events 轮询（1-2s，`?after=cursor` 增量）+ 大脑面板渲染（类型着色）
  - [ ] 状态区更新（壳会话状态/当前阶段/最近动作/连接指示）
  - [ ] 面板可折叠（640px 窄屏适应）
- [ ] `brain-dashboard.css`：紧凑双面板样式 + 类型着色 + 结论（errHits）高亮

**验证**：浏览器打开 `http://127.0.0.1:8000/static/brain-dashboard.html`——无 JS 报错、能列出会话。

## 阶段 3：部署与集成（mypi 侧）

- [ ] 壳启动命令更新（坑 45 disable_timeout）：`OH_STATIC_FILES_PATH=<静态目录> OH_BRAIN_LOG_DIR=<goal_runtime/logs> python -m openhands.agent_server --port 8000`
- [ ] 主 agent 使用流程文档化：三页面布局（布局原语摆位：终端左半上/观测网页左半下或并列 + VS Code 右半不动）
- [ ] goal_runtime/README 或 computer-use/README 记录观测页用法（`http://127.0.0.1:8000/static/brain-dashboard.html`）

**验证**：壳启动后观测页可访问；spawn 大脑子 agent → brain-events 返回其落盘增量。

## 阶段 4：闭环验证（spec §4 验收标准）

- [ ] ① 大脑实时：spawn 后观测页大脑面板 ≤2s 出现 `[已就绪]`
- [ ] ② 小脑实时：小脑 run 后状态机/工具/阶段实时出现
- [ ] ③ 时间线对齐：双面板时间戳一致
- [ ] ④ 小白可读：阶段/状态/errHits 大字醒目，无原始 dump 噪音
- [ ] ⑤ 零干扰：三页面布局下小脑 OCR 感知正常（可跑一次 e2e 冒烟）
- [ ] ⑥ 壳改动最小：无 OH_BRAIN_LOG_DIR 时壳正常（回归）

## 产出物

| 产物 | 位置 |
|------|------|
| 壳端点 | openhands-sdk `brain_events.py` + `api.py` 注册（外部项目） |
| 观测页 | 壳静态目录 `brain-dashboard.html/.js/.css` |
| 文档 | specs/designs 已完成；使用说明入 goal_runtime/README 或 computer-use/README |
| 测试 | 端点 curl 验证 + 观测页浏览器验证 + e2e 冒烟 |

## 风险登记

- 改外部项目（壳）→ 独立模块 + 配置开关 + 回归验证（design §7）
- 轮询开销 → 增量游标（design §7）
