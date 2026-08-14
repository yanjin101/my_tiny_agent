# Postmortem: yolo-icon-detect（plan 59）+ plan 58 归档

> 创建日期: 2026-08-15 07:15
> 场景: plan 59（YOLO 图标检测）实施 + plan 58（Win32 视觉记忆）归档后的复盘。

## 过程合规

- **方向变更**：plan 58（Win32 视觉记忆：光标/z-order/重叠）用户拍板"太复杂，先做 YOLO 通用检测"→ 归档 plan 58 三件套（archive/computer-use/）+ **清理代码残留**。plan 59（YOLO）接替
- 试制先行：onnx 下载 → 格式探针（cxcywh+conf 实证）→ 最小推理验证 → 正式 plan（避免"先写 plan 再发现不可行"）

## 关键教训

1. **归档 plan 不只是文档**——代码残留必须清理：plan 58 归档后，ffi.ts/mcp-server/types/dispatch/测试的 cursor_pos/z_order/occlusion 残留违反"无死代码"，且**未清理残留 import 导致 npm test 报错**（coveringWindows 找不到）。归档时 = 文档 + 代码双清。
2. **试制价值**：YOLO 格式探针（Node 侧误读 cxcywh 为 xywh 出 conf 45+ → Python 实证正确）避免正式实现走弯路；letterbox 回映射 bug 在试制阶段暴露（而非 plan 实施后）。
3. **模型复用**：原项目 nuphus 的 icon_detect.onnx（%APPDATA%\Nuphus\models）直接复用，免重新下载——参考源复用原则。

## 坑记录 + 预防分流

- 坑 103（2026-08-15）：**归档 plan 后代码残留**——plan 58 归档，cursor_pos/z_order/occlusion 残留 5 文件，残留 import 致 npm test 报错。**预防**：🔒 可代码化（removed-symbols check 已拦截已删符号——本次残留是"未删干净"非"删除后复活"，靠审查兜底）；📖 归档时文档 + 代码双清

## 验证

- yolo 12 + screen-mcp/screen-tools/brain-link 全绿；npm test 全绿；check/verify 全绿
- 实机：cu_observe screen_icons 检测输入法区图标（conf 0.71）——端到端

## 结论

plan 59 达成：大脑视觉通道（YOLO 图标检测）工作，plan 58 残留清理完整。**后续**（用户拍板）：基于 YOLO 检测框做视觉记忆（空间认知）——先有检测，再有空间。
