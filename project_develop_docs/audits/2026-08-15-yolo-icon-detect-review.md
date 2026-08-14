# Review: yolo-icon-detect（plan 59）

> 创建日期: 2026-08-15 07:10
> 场景: plan 59（YOLO 图标检测——大脑视觉通道）实施后审查。跨 screen-mcp + screen-tools 单模块（yolo.ts + screen_icons 工具 + 白名单），主 agent 自查（改动中等，含 plan 58 残留清理）。

## 审查对象

- spec: `project_develop_docs/specs/computer-use/yolo-icon-detect.md`
- 实现：yolo.ts（preprocessYolo/decodeYolo/nms + YoloEngine）+ screen_icons 工具 + screen-tools 白名单 + 测试
- **含 plan 58 残留清理**（ffi/mcp-server/types/dispatch/test 的 cursor_pos/z_order/occlusion 全删）

## Spec 对照

| 决策 | 落地 | 说明 |
|------|------|------|
| YOLO 图标检测（替代 Win32 视觉记忆） | ✅ | screen_icons 工具，实机检测图标（conf 0.71 输入法区） |
| Node onnxruntime（复用 detect.ts 模式） | ✅ | yolo.ts 用 ort（1.20.1 已装），零新依赖 |
| 输出契约（像素框 + 置信度） | ✅ | cxcywh→xyxy + conf 过滤 + NMS，返回 {ok, icons, count} |
| 挂 cu_observe | ✅ | OBSERVE_TOOL_NAMES + screen_icons（观察白名单 7 工具） |

## 发现

- 🔴 **plan 58 残留**（已清理）：plan 58 归档后，ffi.ts（getCursorPos/enumWindowsZOrder/rectsOverlap/coveringWindows）+ mcp-server（cursor_pos/z_order/occlusion 实现+注册）+ types（3 条目）+ screen-tools（EXPOSED/OBSERVE/REQUIRED 3 条）+ dispatch（3 case）+ 测试（5 用例）残留——违反"无死代码"硬规则。已全删（git checkout ffi + 手动清理其余），验证通过
- 🟡 **许可证**（已记录待用户决策）：icon_detect.onnx 来自社区（AGPL-3.0，原项目 nuphus 同款）——私有项目影响小，开源会传染；官方 model.pt MIT 但需 ultralytics（重）。当前用 onnx（AGPL 风险用户已知悉）
- 🟡 **坐标约定**：screen_icons 返回**区域相对坐标**（与 screen_perceive_region 一致）——文档已注明
- 💭 模型加载惰性单例（首次调用加载，失败降级 {ok:false}）——合理

## 合规确认

- ✅ module-boundaries（screen-mcp → onnxruntime + ffi；无违规）
- ✅ 零新依赖（onnxruntime 已装）；模型 .mypi/models/icon_detect/（nuphus 副本）
- ✅ 测试：yolo 12 + screen-mcp/screen-tools/brain-link 全绿；npm test 全绿；check/verify 全绿
- ✅ plan 58 残留清零（grep 零命中）

## 结论

**通过**——YOLO 图标检测端到端工作（实机检测输入法区图标），plan 58 残留清理完整。许可证（AGPL）用户知悉决策。
