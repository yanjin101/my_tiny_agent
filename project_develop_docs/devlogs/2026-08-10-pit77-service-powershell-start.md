# 坑 77：serviceStart powershell 启动真实环境失败 + 调试反复试错

> 创建日期: 2026-08-10 23:40
> 场景: agent-server service 常态化（integration-test-workflow 实例）verify:agent-server 判据 B——serviceStart 拉起壳时 powershell Start-Process 反复失败，主 agent 在"反斜杠→双反斜杠→正斜杠→tsx 环境差异"间反复试错多轮，用户叫停进入踩坑审计

## 模块

built-in-cli/service/service-manager.ts（serviceStart powershell Start-Process）+ verify-agent-server.ts（集成测试）+ 测试环境管理

## 输入

- verify:agent-server 判据 B：`mgr.serviceStart()` 拉起 screen-tools(8123) + agent-server(8000)
- service-manager serviceStart 用 `execSync('powershell -NoProfile -Command "Start-Process ..."')` 起进程（Windows 完全脱离方案）

## 输出问题

- 真实环境 serviceStart 失败：`Command failed: powershell ...`——手动 bash/node 跑同样命令却成功
- 已定位一层：路径反斜杠被命令行层吞（`C:\Program Files` → `C:Program Files`，powershell ParserError）——修为正斜杠（Windows API 接受）
- 未完全定位：tsx 环境下（npm run verify → npx tsx）仍 Command failed；手动 node execSync 同命令成功——tsx 运行时 execSync 差异 or 环境残留 or 其他，未查清
- 调试过程自身踩坑：每次手动复现（bash/node 跑 Start-Process）都起一个 screen-tools 残留进程 → 污染 8123 → 下次 verify 因 ERR_SERVICE_PORT_BUSY 失败——**测试污染测试**，浪费多轮

## 根因

- service-manager 既有 bug（serviceStart 真实环境 powershell 启动路径/引号问题——之前 screen-tools 可能靠早期版本/手动拉起，service.test.ts 用 mock io 未覆盖真实 powershell）
- 主 agent 调试方法不当：① 反复试错（改转义→重跑 verify）不先定位（看 stderr/隔离复现）② 手动复现污染环境不清理 ③ 几次失败只打印 e.message 不看 e.stderr

## 修复（部分）

- service-manager psCmd 路径反斜杠 → 正斜杠（坑 77 已修——powershell -Command 命令行层吞 `\`）
- Start-Process 失败重试 1 次（0xC0000142 假设偶发——**实测无效**，verify 场景稳定复现）
- **未定位**：verify 场景（B 前 serviceStop 后）0xC0000142 稳定复现；手动 node/tsx 单独 execSync 同命令成功——**serviceStop 是触发源假设**（killOrphans powershell 密集调用副作用 or 系统级），待隔离验证（B 前不清场直接 serviceStart，区分"serviceStart 自身" vs "serviceStop 后遗症"）

## 预防

- 📖 **调试纪律（本次教训）**：① 失败先看 e.stderr（不是只看 e.message）② 手动复现会污染环境——复现后立即清理，测试不污染测试 ③ 同一方向最多 2 次尝试（用户级规则），2 次后停止审计，不反复试错
- 📖 **service-manager 真实环境验证缺口**：service.test.ts 用 mock io，未覆盖真实 powershell Start-Process——集成测试（verify:agent-server）暴露；0xC0000142 待隔离定位后补 serviceStart 真实启动的回归
- 案例：本坑留档
