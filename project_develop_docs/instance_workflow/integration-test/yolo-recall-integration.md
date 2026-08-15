# Instance Workflow: yolo-recall-integration — YOLO 图标检测 + 记忆召回集成测试

> 创建日期: 2026-08-15 06:45
> 场景: 集成测试——验证 plan 59（YOLO screen_icons 图标检测）+ plan 60（cu_recall 决策前记忆召回）在真实服务链路的可用性。**主 agent 亲自跑集成测试脚本（非 e2e 四契约——本实例不建大脑会话，只验证工具面服务集成正确）。**
> 模板: `integration-test-workflow`（contract.md + execute.md）

## 测试对象（被测代码）

| 对象 | 实现 | 服务链路 | 改动来源 |
|------|------|---------|---------|
| `screen_icons`（YOLO 图标检测） | `src/screen-mcp/src/mcp-server.ts` detectIcons + `.mypi/models/icon_detect/icon_detect.onnx`（80MB） | screen-tools http 8123（MCP tools/call）→ 引擎 | plan 59 |
| `cu_recall`（决策前记忆召回） | `src/openhands-tools/brain-save-mcp.ts` handleRecall | stdio MCP（壳随大脑会话 spawn） | plan 60 |
| 观察白名单 | `src/screen-tools/types.ts` OBSERVE_TOOL_NAMES | 静态导出（单测可断言） | plan 56 + 59 |

## 预期行为 → 可验证判据表（Step 1 需求契约）

| # | 预期行为 | 可验证判据（命令/脚本可机械判定） |
|---|---------|----------------------------------|
| 1 | screen-tools 8123 服务可用 | `curl POST :8123/mcp` 或服务就绪探测 → 200/JSON-RPC 响应 |
| 2 | screen_icons 真实推理成功 | tools/call screen_icons → `ok:true`，无 "YOLO 引擎加载失败" 错误串 |
| 3 | screen_icons 返回结构正确 | 返回 `icons` 数组；`count>0` 时元素含 `x1`/`y1`/`x2`/`y2`/`conf` 字段（YoloBox 契约——单类检测无 class；count=0 为合法空检测） |
| 4 | screen_icons 支持区域参数 | 带 `x/y/width/height` 调用 → 正常返回（区域截图→推理，不报错） |
| 5 | brain-save-mcp 白名单暴露 cu_recall | 测试内 `startBrainSaveMcpServer`（注入临时/真实 root）tools/list → 含 `cu_recall`，且只 4 工具 |
| 6 | cu_recall 指定 goalKey 召回 | 指定 `e2e-mst740nu`（真实 pitfalls 存在）→ `count≥1`，命中 source=pitfalls |
| 7 | cu_recall keywords 子串筛选 | `keywords:["输入法"]` → hits 全部含"输入法"（已确认 e2e-mssfbdih/mssfwtq1/mstfbrze 三个 goal pitfalls 含） |
| 8 | cu_recall 跨 goal 读取 | 不指定 goalKey → `count≥1`（多 goal pitfalls 存在），goalKey 字段区分来源 |
| 9 | 观察白名单含 screen_icons | 单测/脚本断言 `OBSERVE_TOOL_NAMES.includes("screen_icons")` |

## 自测试命令

- 独立脚本 `src/test/integration/yolo-recall-integration.ts`（tsx 直接跑，不并入 vitest——避免 mock 层干扰）：
  `npx tsx --import ./src/bin/register-raw-text-loader.mjs src/test/integration/yolo-recall-integration.ts`（重定向日志读，不接管道——test-guard）
- 脚本两段：① 真实 http POST 8123 tools/call screen_icons（服务链路）；② 直接 import `handleRecall`/`TOOLS`/`OBSERVE_TOOL_NAMES`（真实读 `.mypi/goal_memory/`）

## 前置条件（环境事实）

- [x] YOLO 模型存在：`.mypi/models/icon_detect/icon_detect.onnx`（80305670 字节，08-15 05:52）
- [x] goal_memory 有真实数据：≥10 个 goal 目录含 pitfalls.md（如 `e2e-mst740nu`），部分含 workflow-*.md
- [ ] screen-tools 8123 活着（当前 status 确认 alive）——但**进程可能跑旧代码**（新 screen_icons 是 plan 59 加的）→ 需重启加载新代码
- [ ] 屏幕上有图标可检测（实机桌面非空——YOLO 检测任务栏/图标；若无图标 → 判据 2 改判"ok:true 且不报错"，count 可能 0 不判死）
- 环境：中文回答；test-guard 禁"测试命令+管道"——重定向 `> "$TEMP/xxx.log" 2>&1` 再读

## 熔断

- 重复踩坑 ≥10 次 或 耗时 ≥5 分钟未突破 → 退出进审计（落盘坑 + 复盘 + 闭坑分流）
- 判据红 → 退出测试 → bug-fix-workflow（复现→定位→最小修复→回归→重进）

## 执行结果（2026-08-15 06:47）

**全判据绿（10/10），EXIT=0**：
- 段① screen_icons（8123 真实服务）：判据 1-4 全过——全屏推理 ok、icons 元素含 x1/y1/x2/y2/conf、400x300 区域推理正常
- 段② cu_recall（真实 .mypi/goal_memory/）：判据 5-8 全过——白名单 4 工具、e2e-mst740nu 指定召回、keywords「输入法」筛选命中、跨 goal 读取
- 判据 9：观察白名单含 screen_icons ✓
- 回归：`npm run verify` EXIT=0（typecheck + 全量测试全模块绿 + check 25 项全绿 + 解耦/存储断言通过）

**产物**：集成测试脚本 `src/test/integration/yolo-recall-integration.ts`（独立可执行，不入 vitest）

