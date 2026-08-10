#!/usr/bin/env bash
# =============================================================================
# supervisor-bridge.sh — 监督桥（subagent-bridge）：主 agent 自律监督
# 用途：调 serve 监督端点（POST /api/judge/check，端点在 serve 内跑监督者 kimi 会话
#   + 监督任务书 + 轮询结论）→ 拿提醒信号 → 输出退出（宿主 task 终止 →
#   <notification> 注入主 agent loop，事件驱动唤醒，主 agent 不轮询不阻塞等待）。
#   - 有提醒 → 输出 "SUPERVISOR_REMINDER: <提醒文本>" + exit 0
#   - 无提醒 → 空输出 + exit 0（主 agent 感知后无提醒继续）
#   - 错误（端点失败/解析失败）→ 输出 "SUPERVISOR_ERROR: ..." + exit 0
#   （bash 只做"信号 → notification"传输，不承担监督判断——判断权在主 agent，坑 53）
# 重启义务（软约束，务必遵守）：监督桥是短命 task（一轮一查）——主 agent 处理完
#   提醒后【必须重启本监督桥】，否则失去监督（一轮提醒一轮监督 = 持续监督的实现）。
#   本桥 = 主 agent 自律监督（CLI 版 runSubagent）——重启用 subagent CLI（重新启动本桥）；
#   大脑侧监督重启对应 subagent MCP（subagent_start），措辞不混写。详见
#   src/openhands-serve/README.md「监督桥（subagent-bridge）」节。输出提醒时附加重启提醒行
#   （notification 内容——主 agent 处置后看到，不会忘）。
# 环境：SERVE_BASE_URL（serve 监督端点地址，默认 http://127.0.0.1:17892）
# 用法：主 agent run_command 后台启动：SERVE_BASE_URL=http://127.0.0.1:17892 bash <本脚本>
# 超时预算（🔴-1 处置）：curl -m 对齐端点侧 subagent 超时（serve SUBAGENT_WAIT_TIMEOUT_MS=300s）
#   + 20s 余量 = 320s——旧 60s 在慢检查（>60s）时 curl 中断谎报"serve 不可达" + 端点侧孤儿会话；
#   curl exit 28（CURLE_OPERATION_TIMEDOUT）= 真超时，SUPERVISOR_ERROR 消息不归因 serve 未启动。
# =============================================================================
set -u

BASE_URL="${SERVE_BASE_URL:-http://127.0.0.1:17892}"

RES="$(curl -s -m 320 -X POST "${BASE_URL}/api/judge/check" -H 'Content-Type: application/json' -d '{}' 2>/dev/null)"
CURL_EXIT=$?
if [ ${CURL_EXIT} -ne 0 ]; then
  # 超时（exit 28）≠ 连接失败：端点侧 subagent 300s 预算内未返回（监督会话可能卡住），
  # 消息不得归因于 serve 未启动（误导主 agent 排查方向）。
  if [ ${CURL_EXIT} -eq 28 ]; then
    echo "SUPERVISOR_ERROR: 监督端点检查超时（curl 320s 预算耗尽——端点侧 subagent 300s 预算未产出结论，监督会话可能卡住）"
  else
    echo "SUPERVISOR_ERROR: 监督端点调用失败（curl 退出码 ${CURL_EXIT}，serve 未启动或不可达）"
  fi
  exit 0
fi

# 解析端点响应（node，管道内 stdin 读全量）：ok:false → ERROR；data.reminder 非空 → REMINDER；否则 NONE。
# 输出格式 "<KIND>|<text>"——主 agent 按前缀区分提醒/错误，bash 不做语义判断（坑 53）。
PARSED="$(printf '%s' "${RES}" | node -e "
let d='';
process.stdin.on('data', c => d += c);
process.stdin.on('end', () => {
  try {
    const j = JSON.parse(d);
    if (!j || j.ok === false) { console.log('ERROR|' + (j.message || j.code || '监督端点返回错误')); return; }
    const r = j.data && typeof j.data.reminder === 'string' ? j.data.reminder.trim() : '';
    console.log(r.length > 0 ? 'REMINDER|' + r : 'NONE|');
  } catch { console.log('ERROR|监督端点响应非 JSON'); }
});
" 2>/dev/null)"
if [ $? -ne 0 ]; then
  echo "SUPERVISOR_ERROR: 监督端点响应解析失败"
  exit 0
fi

case "${PARSED}" in
  REMINDER\|*)
    echo "SUPERVISOR_REMINDER: ${PARSED#REMINDER|}"
    # 重启提醒（notification 内容——主 agent 处置后看到，不会忘）：
    # 监督桥 = 主 agent 自律监督（CLI 版 runSubagent）——重启对应 subagent CLI。
    # 大脑侧监督（MCP 版）重启措辞不同（subagent MCP），见 serve README「监督桥」节——不混写。
    echo "若可能继续犯错，请重新使用 subagent CLI 启动监督（监督不中断——处理完提醒后必须重启监督桥）"
    ;;
  ERROR\|*)
    echo "SUPERVISOR_ERROR: ${PARSED#ERROR|}"
    ;;
esac
exit 0
