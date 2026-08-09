# screen-tools / screen-mcp 审查知识（reviewer 注入）

> 创建日期: 2026-08-09
> 场景: 08 screen 工具服务（消费层 src/screen-tools/ + 引擎 src/screen-mcp/）对抗式审查的知识注入——审查按本文件 + spec/design/plan 对照代码。

## 模块定位

- **src/screen-tools/**（消费层）：MCP 面（stdio/http server），11 个 screen_* 工具白名单；ScreenMcpBridge spawn 引擎（进程边界，JSON-RPC over stdio，**不 import 引擎代码**）
- **src/screen-mcp/**（引擎）：独立可 spawn 进程，14 工具（11 暴露 + 3 内部原语）；vision 复用 src/ocr/（import 方向 screen-mcp → ocr，允许）；koffi Win32 FFI
- **不注册**主 agent 工具面（computer-use 未注册拍板延续）；供子 agent 经 MCP 连接使用

## Spec 决策表（审查对照）

| 决策 | 内容 |
|------|------|
| 模块放置 | src/screen-tools/ + src/screen-mcp/ 平级 |
| vision 复用 | import src/ocr/（不复制参考源 vision/） |
| 注册策略 | 不注册主 agent 工具面 |
| tool-service/mcp-config | 不移植 |
| koffi | 顶层依赖 ^2.9.1（实装 2.16.3） |
| Python | 复用 .mypi/ocr-venv；window-facts/win32-place 纯 ctypes |
| env | vision 接 OCR_*；新增 SCREEN_MCP_BIN/SCREEN_MCP_ROOT |
| 消费层与引擎边界 | 进程边界（spawn + JSON-RPC），module-boundaries 红线 screen-tools→screen-mcp 禁止 |

## 已知坑（审查重点）

1. **进程边界**：消费层不得 import 引擎代码（只 spawn + JSON-RPC）——查 src/screen-tools/ 有无 import src/screen-mcp/
2. **vision 复用一致性**：src/ocr 导出符号与调用点一致（PaddleOcr/WinOcrServer/merge/upscale/bmp/recognize）——engine 若自己复制 vision 文件 = 违规
3. **env 漂移**：SCREEN_MCP_*（引擎）vs OCR_*（vision）——引擎调用 src/ocr 时用 OCR_* 命名；SCREEN_MCP_BIN 只用于引擎脚本路径
4. **盘符硬编码**：no-user-path 硬规则——src/screen-tools/ src/screen-mcp/ 无盘符（参考源 http-mcp 的盘符 fallback 已去除）
5. **工具面一致性**：引擎 14 工具 vs 消费层白名单 11（EXPOSED_TOOL_NAMES）——新增工具两处登记
6. **koffi 原生模块**：node ABI 兼容（装 2.16.3，self-test 已证）
7. **临时目录**：引擎用 {cwd}/.mypi/temp
8. **测试串行**：测试文件 {name,fn} 数组 + 末尾 for await（不用 Promise.all 立即入队）
9. **P/F: 协议**：win-ocr.py 的 `P:`base64 / `F:`path 协议记法——文档写 `P:`base64 格式（P:/ 会被 no-user-path 误判盘符）
10. **工具参数透传彻底性（08 审查 🟡-1/2）**：schema 承诺的可选参数（如 roi）与多列参数（如 mid_hwnd）必须逐参数对照消费层 dispatch 是否透传——`screen_perceive` roi 曾静默丢弃、`screen_layout_windows` mid_hwnd 曾丢弃；schema 描述 vs 实现读取逐字段核对
11. **同一工具名双实现（Python vs FFI）**：screen_layout_windows 消费层 Python 路径（win32-place 硬编码 1280×1400）vs 引擎 FFI 路径（工作区动态）行为不同——schema 描述需注明双实现差异，改动须两处同步

## 参考源对照

- 消费层参考源：openhand_service/tools/（screen-bridge/dispatch/digest/layout/throttle/types/mcp-client/server/index/entry/http-entry-screen/win32-place.py）
- 引擎参考源：mcp_service/mcp_tools/screen-mcp/（bin/src/{index,mcp-server,self-test,cache,digest,types}/win32/{ffi,capture-session,ffi.smoke}/tests/smoke-screen-tools.mts）
- 参考源路径用 MYPI_REF 环境变量标注，不硬编码
