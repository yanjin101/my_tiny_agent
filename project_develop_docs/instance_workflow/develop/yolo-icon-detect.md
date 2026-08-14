# 任务实例：YOLO 图标检测（通用视觉元素检测）

> 创建日期: 2026-08-15 06:40
> 场景: 大脑"视觉记忆"痛点（鼠标遮挡误判/图标识别）——原计划 Win32 视觉记忆（plan 58）太复杂已归档。改走 YOLO 通用视觉检测（原项目 nuphus 验证过：OmniParser icon_detect onnx 80MB 本地推理）。试制已验证：onnx 就位 + 输出格式 cxcywh+conf + 检测/NMS 可行（letterbox 回映射 bug 待修）。

## 当前阶段

- Spec（待写）→ Design → Plan → Implement → Test → Verify

## 本任务判据/验收要点

1. **YOLO 图标检测工具**：screen 工具面新增图标检测（识别屏幕中图标/按钮/UI 元素，返回像素框 + 置信度）
2. **Node 侧 onnxruntime**（复用 detect.ts 模式——本项目 OCR 是 Node onnxruntime，不引入 Python）
3. **letterbox 640 预处理 + cxcywh→xyxy 后处理 + NMS**（正确实现，修复试制 bug）
4. **挂 cu_observe**（大脑眼睛的"视觉"通道，与 OCR 文本互补）
5. check --strict / npm test / npm run verify 全绿

## 关键决策/上下文（防压缩丢失）

- 模型：`%APPDATA%\Nuphus\models\icon_detect.onnx`（80.3MB，原项目 nuphus 副本）→ 已复制到 `.mypi/models/icon_detect/icon_detect.onnx`
- 输出格式（试制实证）：`[1,5,8400]` = cxcywh + conf（0-1 正常）——8400 = 三尺度候选
- 预处理：640×640 letterbox（保持宽高比 + pad 114）；输入 `images [1,3,640,640]` float32 /255（RGB）
- 后处理：cxcywh→xyxy + conf 过滤 + NMS（iou 0.5）
- 许可证：社区 onnx AGPL-3.0（原项目标注风险）；官方 model.pt MIT 但需 ultralytics（重）——**用已下载 onnx（AGPL 风险用户已见原项目记录）或后续换 MIT**
- 参考：原项目 nuphus-mcp.md（YOLO 启用记录）+ OmniParser handler.py（ultralytics 版推理逻辑）
- Node onnxruntime 已装（1.20.1，OCR 在用）

## 待确认项

- 许可证取舍（AGPL onnx vs MIT pt+ultralytics）——实施前用户拍板
