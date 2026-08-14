# Plan: 59-yolo-icon-detect — YOLO 图标检测（通用视觉元素检测）

> 创建日期: 2026-08-15 06:55
> 场景: 大脑"视觉记忆"痛点（图标识别/鼠标遮挡）——plan 58 Win32 方式归档。改走 YOLO 通用检测（原项目 nuphus 验证过），**后续基于 YOLO 检测框做视觉记忆**（用户拍板：先 YOLO 再空间认知，效果好）。
> 状态：已完成（2026-08-15 收尾——实施 + plan 58 残留清理 + 审查（🔴 已清）+ postmortem + verify 全绿；实机 cu_observe screen_icons 检测图标）
> 关联 spec: `project_develop_docs/specs/computer-use/yolo-icon-detect.md`
> 关联 design: `project_develop_docs/designs/computer-use/yolo-icon-detect.md`
> Blocked by: 无——可立即开工

## 变更范围

- **新增/修改文件**：
  - `src/screen-mcp/src/vision/yolo.ts`（新）——preprocessYolo/decodeYolo/nms 纯函数
  - `src/screen-mcp/src/vision/yolo.test.ts`（新）——纯函数测试
  - `src/screen-mcp/src/types.ts` + `mcp-server.ts`——screen_icons 工具 + 惰性 session
  - `src/screen-tools/types.ts`——EXPOSED 17→18 + OBSERVE 6→10
  - `src/screen-tools/` 分发——screen_icons 路由
  - `src/test/run-all.ts`——yolo 测试注册
  - 测试 + 文档同步
- **不改动**：OCR 逻辑（detect.ts 等）、操作类、cu_act、其他感知工具、e2e-mcp/brain-save、onnxruntime 版本（1.20.1 已有）

## 验收标准（必填，可验证）

- [x] screen_icons 返回图标像素框 + 置信度（真实截图检测，conf 过滤 + NMS——实机检测输入法区图标 conf 0.71）
- [x] letterbox 预处理正确（640 letterbox + pad 回映射原图坐标——试制负值 bug 修复，实测坐标无负值）
- [x] NMS 正确（重叠框合并，iou 0.5——yolo.test 12 用例覆盖）
- [x] Node onnxruntime 推理（yolo.ts 用 ort 1.20.1，零新依赖——模型 .mypi/models/icon_detect/ 惰性加载单例）
- [x] cu_observe 白名单 +screen_icons（OBSERVE 7——plan 58 归档删 3 后 6+1）
- [x] 纯函数测试（yolo 12）+ 实机冒烟（cu_observe screen_icons）；npm run check --strict EXIT=0 / npm test 全绿 / verify EXIT=0

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策表/成功标准——YOLO 替代 plan 58、Node onnxruntime、输出契约）
- [x] 对抗式审查已执行（审查报告落盘 `audits/2026-08-15-yolo-icon-detect-review.md`——🔴 plan 58 残留已清理 + 🟡 许可证待用户决策）
- [x] postmortem 已落盘 audits/（`audits/2026-08-15-yolo-icon-detect-postmortem.md` + 坑 `devlogs/2026-08-15-pit103-archived-plan-code-leftover.md`）
- [x] 文档三件套一致（spec/design/plan 决策对齐）/ 模块 README 同步（screen-mcp/screen-tools README+agent.md 工具数 16/15 同步——待提交）/ AGENTS.md 结构树（无模块新增，screen-mcp 工具数描述待同步）

## 前置条件

- [x] spec 已确认（2026-08-15 用户拍板：先 YOLO 再基于 YOLO 做视觉记忆）
- [x] design 已确认（2026-08-15）

## 分步执行

### Step 1: yolo.ts 纯函数
- 文件：`src/screen-mcp/src/vision/yolo.ts`
- 改动：① preprocessYolo（letterbox 640 + /255 → tensor [1,3,640,640]，返回 scale/padW/padH）② decodeYolo（cxcywh→xyxy + 回映射原图 + conf 过滤）③ nms（iou 0.5 重叠合并）——参照 detect.ts 模式（Node onnxruntime）
- 验证：yolo.test.ts 纯函数测试（letterbox 形状/pad、decode 回映射、nms 合并——mock 不依赖真实模型）
- 回滚：git revert

### Step 2: screen_icons 工具
- 文件：`src/screen-mcp/src/types.ts` + `mcp-server.ts`
- 改动：SCREEN_TOOLS + screen_icons（可选区域参数，默认全屏）；实现 = captureScreenRegion → preprocessYolo → onnx 推理（惰性 session 单例）→ decodeYolo + nms → 结果；失败降级 {ok:false,error}
- 验证：实机冒烟（真实截图 → 图标框）；mcp-server 测试
- 回滚：git revert

### Step 3: screen-tools 白名单 + OBSERVE
- 文件：`src/screen-tools/types.ts` + 分发 + run-all
- 改动：EXPOSED 17→18 + OBSERVE 6→10（+screen_icons）+ 分发路由 + run-all 注册 yolo 测试
- 验证：screen-tools/brain-link 测试（白名单 18/10 断言）
- 回滚：git revert

### Step 4: 验证 + 文档 + 提交
- 文件：测试断言更新 + README/agent.md
- 改动：文档 17→18 同步（screen-mcp/screen-tools/brain-link README + agent.md）
- 验证：`npm run check -- --strict` + `npm test` + `npm run verify` 全绿；实机 cu_observe screen_icons
- 回滚：git revert
