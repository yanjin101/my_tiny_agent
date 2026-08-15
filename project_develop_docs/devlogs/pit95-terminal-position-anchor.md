# 坑 95：三分屏 terminal 硬编码标题不可靠——kimi 终端标题随内部视图变

> 创建日期: 2026-08-16 02:00
> 场景: e2e 第 4 轮——大脑搭好三屏（layout x=0/640/1280 全对），但 cu_status 诊断报「缺 terminal 屏」：kimi 终端标题是 `/mcp-config`（当前视图页），不含硬编码 titleHints（kimi/terminal/终端/user）→ 诊断误报 → 大脑困惑读源码研究（2.3 分钟浪费）。

## 现象

- 三屏几何全对（layout 后 terminal x=0 w=640 / dashboard 640/w640 / vscode 1280/w1280）
- cu_status 诊断：`屏「terminal」（kimi/terminal/终端/user）未找到`——误报
- 大脑看到"窗口明明在但诊断说缺"矛盾 → 读 brain-link.ts 源码研究 phase 门禁逻辑（源码偏离）
- 最终大脑自行判断"环境事实，跳过"，绕过门禁继续任务

## 根因

checkThreeScreenReady 的 terminal 匹配 = **标题硬编码**（`titleHints: ["kimi","terminal","终端","user"]`）+ 几何。但 **kimi 终端标题 = 当前内部视图**（/mcp-config、/devlog、/chat...随用户操作变）——任何硬编码标题关键词列表都会过时（下次视图变又失效）。

**对比**：dashboard（`dashboard/8124/观测`——Chrome 打开 :8124 标题含"观测"）和 vscode（`Visual Studio Code`）标题是**应用级稳定**的，硬编码可靠；只有 kimi 终端标题是**视图级易变**的。

## 修复（坑 95）

**terminal 屏改为纯位置定位**（不看标题）：
```js
// terminal：x=0 最左列 + 宽度≈w1 即命中——kimi 终端标题随视图变不可靠，位置是 layout 摆出来的稳定锚
if (pane.pane === "terminal") {
  return rect.x <= 40 && Math.abs(rect.width - pane.width) <= 80;
}
```
诊断同步：terminal 缺失报**位置问题**（"最左列 x=0 无窗口/宽度不符，用 layout 摆到 left_hwnd"）而非标题问题（大脑无法改 kimi 标题）。

dashboard/vscode 保持标题+几何（应用级标题稳定）。

## 预防分流

- **🔒 代码（本修复）**：terminal 位置定位（x=0 锚）
- **📖 案例**：窗口身份判定的"标题 vs 位置"取舍——**应用级稳定标题用标题匹配，视图级易变标题（kimi 终端）用位置锚**；硬编码标题关键词必然过时（视图/版本演化）

## 验证

- brain-link 37 测试全绿（新增坑 95 两场景：标题 /mcp-config 位置对 → 命中；标题 kimi 但位置错 → 诊断报位置）
- typecheck 通过

## pit95-2：hwnd 失效工具设计优化（坑 2 根治——布局失败不知道哪个句柄失效）

**问题**：VS Code 窗口 hwnd 反复失效（右上角误关/重建），layout 返回 `ok:false` 但不说明哪个 hwnd 失效 → 大脑逐个 title 验证探索（第 4 轮实测 ~1 分钟）。

**三方案（全部落地）**：
- **方案 A**：screen-mcp layoutWindows 布局前 `isWindow()` 校验三 hwnd → 失效返回 `invalid_hwnds: ["right_hwnd(461122)"]` + 错误"重新获取句柄再 layout"（新增 FFI `isWindow`）
- **方案 B**：screen_window_title 对失效 hwnd 返回 `{ok:false, title:null, invalid:true}`——大脑 title 验证一次便知
- **方案 C**：注入模板补 hwnd 失效确定性流程（layout 失败 → invalid_hwnds → title 确认 → 重启拿新 hwnd）

**验证**：ffi 15 + brain-link 37 测试全绿；实机 title 失效 hwnd → `invalid:true`。
