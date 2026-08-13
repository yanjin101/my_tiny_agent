# Design 索引: computer-use 模块

> computer-use 模块的设计文档聚簇（多份设计时用文件夹，对齐 `specs/computer-use/` 的聚簇方式）。

| 文档 | 回答什么 | 状态 |
|------|---------|------|
| `openhands-shell.md` | 交互层架构：agent-server + openhands-client 消费层 + brain-control MCP 工具面 + **进程生命周期管理（App 级 service）**——**v3 supervision-hardening 版**（2026-08-06 重写：MCP http 长驻 + service 统一进程管理 + 交互层功能边界；2026-08-07 代码事实核对：路径/待办状态同步；旧版归档） | 当前 |
| `brain-dashboard.md` | 大脑观测面板：三页面布局 + agent-server API 消费 + brain-events 端点 | 当前（2026-08-06 新建，待评审） |
| `screen-mcp.md` | 自研 screen-mcp 引擎（L1 手眼，替代 nuphus）：技术栈/双通道/准确率/性能 | 当前（代码事实：`mcp_service/mcp_tools/screen-mcp/` + `openhand_service/tools/` 消费层） |

**归档历史**：`designs/archive/openhands-shell-2026-08-04.md`（v1 设计稿）→ `openhands-shell-2026-08-06-code-fact.md`（v2 代码事实版）→ `openhands-shell-2026-08-06-supervision-hardening.md`（v2 + §3.4 增量，2026-08-06 归档）→ 当前 v3 重写版；`designs/archive/engine-2026-08-06-archived.md`（旧 MVP 引擎设计——nuphus adapter + engine.ts run/resume + kimi -p 反射弧 + stdio 插件，D7 换自研 screen-mcp、D8 大脑解耦后归档，仅追溯）。

**相关文档**：架构 spec `specs/computer-use/architecture.md`（WHAT/WHY，本文件夹设计的依据）；workflow spec `specs/archive/computer-use-workflow-spec.md`；**模块生命周期总纲 `../module-lifecycle.md`**（Scope = identity + lifetime，重构后各模块生命周期确认）；实现代码 `mcp_service/mcp_tools/computer-use/` + `openhand_service/`（消费层 + screen 工具服务）。
