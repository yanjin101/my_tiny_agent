#!/usr/bin/env bash
# =============================================================================
# supervisor-bridge.sh — 监督桥 v2（subagent-bridge，plan 24 演进）
# 用途：主 agent 自律监督（一个监督者（steer）监督多个 agent 执行者）——对每个执行者
#   task_id **定时轮询**完成状态（serve GET /api/subagent/{task_id} 单次查询立即返，
#   无挂起——plan 24 去超时挂起）→ 处理完一个继续下一个 → 全部完成退出（宿主 task
#   终止 → <notification> 注入主 agent loop，事件驱动唤醒，主 agent 不阻塞等待）。
# 两种模式：
#   1. 轮询模式（默认）：bash supervisor-bridge.sh <task_id> [...]（或 TASK_IDS="a b c" env）
#      对每个 task_id 循环查询：running → 继续轮询（sleep POLL_INTERVAL）；
#      finished + 输出非空 → "SUPERVISOR_REMINDER: <task_id>: <output>"（执行者结论/
#      监督者提醒文本——主 agent 感知处置）；finished + 空输出 → 不打扰；error →
#      "SUPERVISOR_ERROR: <task_id>: <错误>"；处理完一个继续下一个，全部完成 exit 0。
#   2. 检查模式（--check [session_id]）：调 POST /api/steer/check（serve 内跑监督者
#      kimi 会话 + 任务书 + 等结论）→ 有提醒输出提醒 / 无提醒空输出 / 错误输出错误
#      → exit 0（plan 22 原始形态保留；plan 25 从 judge 命名解耦——steer = 监督纠偏）。
# 会话复用（监督者单实例——壳会话不堆积）：检查模式第一次 spawn（无 session 记录）后
#   把返回的 steer_session 持久化到 ${SUPERVISOR_SESSION_FILE}（默认 .mypi/temp/
#   supervisor-session），后续复用该 session 调 /api/steer/check {session}——监督者
#   同一实例，kimi 历史累积监督标准，不并发（用户拍板单实例）。
# 重启义务（软约束，务必遵守）：监督桥是短命 task（一轮轮询/一次检查）——主 agent
#   处理完提醒后【必须重启监督桥】，否则失去监督（一轮提醒一轮监督 = 持续监督的实现）。
#   本桥 = 主 agent 自律监督（CLI 版 runSubagent）——重启用 subagent CLI（重新启动本桥）；
#   大脑侧监督重启对应 subagent MCP（subagent_start），措辞不混写。详见
#   src/openhands-serve/README.md「监督桥（subagent-bridge）」节。输出提醒时附加重启提醒行
#   （notification 内容——主 agent 处置后看到，不会忘）。
# 环境：
#   SERVE_BASE_URL     serve 地址（默认 http://127.0.0.1:17892）
#   POLL_INTERVAL      轮询间隔秒（默认 30）
#   TASK_IDS           任务 id 列表（空格分隔；命令行参数优先）
#   PROJECT_ROOT       项目根（默认 pwd；会话文件落点基准）
#   SUPERVISOR_SESSION_FILE 监督者会话文件（默认 ${PROJECT_ROOT}/.mypi/temp/supervisor-session）
#   SUPERVISOR_SESSION 检查模式会话注入（env 优先于会话文件；--check 参数最高）
# 超时预算：检查模式 curl -m 320 对齐端点侧 subagent 超时（serve SUBAGENT_WAIT_TIMEOUT_MS=300s）
#   + 20s 余量——curl exit 28（CURLE_OPERATION_TIMEDOUT）= 真超时，错误消息不归因 serve 未启动
#   （🔴-1 处置）；轮询模式单次查询立即返（无挂起），curl -m 10 足够（服务不可达跳过本轮
#   不误判完成——下一轮重试）。
# =============================================================================
set -u

BASE_URL="${SERVE_BASE_URL:-http://127.0.0.1:17892}"
POLL_INTERVAL="${POLL_INTERVAL:-30}"
PROJECT_ROOT="${PROJECT_ROOT:-$(pwd)}"
SESSION_FILE="${SUPERVISOR_SESSION_FILE:-${PROJECT_ROOT}/.mypi/temp/supervisor-session}"

# --- 参数解析：--check → 检查模式；其余 → 轮询模式 task_id 列表 ---
MODE="poll"
ARGS=()
SESSION_ARG=""
for arg in "$@"; do
  if [ "${arg}" = "--check" ]; then
    MODE="check"
    continue
  fi
  if [ "${MODE}" = "check" ] && [ -z "${SESSION_ARG}" ]; then
    SESSION_ARG="${arg}"
    continue
  fi
  ARGS+=("${arg}")
done

# --- 轮询模式：多 task_id 定时轮询（plan 24：一个监督者（steer）轮询多个执行者） ---
if [ "${MODE}" = "poll" ]; then
  TASK_LIST=("${ARGS[@]}")
  if [ "${#TASK_LIST[@]}" -eq 0 ]; then
    read -r -a TASK_LIST <<< "${TASK_IDS:-}"
  fi
  if [ "${#TASK_LIST[@]}" -eq 0 ]; then
    echo "SUPERVISOR_ERROR: 无 task_id（用法：bash supervisor-bridge.sh <task_id> [...] 或 TASK_IDS='a b c' bash supervisor-bridge.sh）"
    exit 0
  fi
  # 入口去重（🔴-1：重复 task_id 时 DONE_LIST 跳过分支不递减 REMAINING → 死循环；sort -u 去重更干净）
  TASK_LIST=($(printf '%s\n' "${TASK_LIST[@]}" | grep -v '^$' | sort -u))

  # 单次查询（无挂起）→ "<KIND>|<text>"：RUNNING / FINISHED|<output> / ERROR|<message>
  parse_poll() {
    printf '%s' "$1" | node -e "
let d='';
process.stdin.on('data', c => d += c);
process.stdin.on('end', () => {
  try {
    const j = JSON.parse(d);
    if (!j || j.ok === false) { console.log('ERROR|' + (j.message || j.code || '查询端点返回错误')); return; }
    const s = j.data && j.data.status;
    if (s === 'finished') console.log('FINISHED|' + (j.data.output || ''));
    else if (s === 'error') console.log('ERROR|执行者会话终态非 finished');
    else console.log('RUNNING|');
  } catch { console.log('ERROR|查询端点响应非 JSON'); }
});
" 2>/dev/null
  }

  DONE_LIST=""
  REMAINING="${#TASK_LIST[@]}"
  while [ "${REMAINING}" -gt 0 ]; do
    for tid in "${TASK_LIST[@]}"; do
      # 已处理完的任务跳过（处理完一个继续下一个）
      case " ${DONE_LIST} " in
        *" ${tid} "*) continue ;;
      esac
      RES="$(curl -s -m 10 "${BASE_URL}/api/subagent/${tid}" 2>/dev/null)"
      CURL_EXIT=$?
      if [ ${CURL_EXIT} -ne 0 ]; then
        # 服务暂时不可达 ≠ 任务完成——跳过本轮继续轮询（下一轮重试），不误判完成
        continue
      fi
      KIND_TEXT="$(parse_poll "${RES}")"
      case "${KIND_TEXT}" in
        RUNNING\|*) : ;; # 未完成 → 继续轮询
        FINISHED\|*)
          DONE_LIST="${DONE_LIST} ${tid} "
          REMAINING=$((REMAINING - 1))
          OUT="${KIND_TEXT#FINISHED|}"
          if [ -n "${OUT}" ]; then
            echo "SUPERVISOR_REMINDER: ${tid}: ${OUT}"
            # 重启提醒（notification 内容——主 agent 处置后看到，不会忘）：
            # 监督桥 = 主 agent 自律监督（CLI 版 runSubagent）——重启对应 subagent CLI。
            # 大脑侧监督（MCP 版）重启措辞不同（subagent MCP），见 serve README「监督桥」节——不混写。
            echo "若可能继续犯错，请重新使用 subagent CLI 启动监督（监督不中断——处理完提醒后必须重启监督桥）"
          fi
          ;;
        ERROR\|*)
          DONE_LIST="${DONE_LIST} ${tid} "
          REMAINING=$((REMAINING - 1))
          echo "SUPERVISOR_ERROR: ${tid}: ${KIND_TEXT#ERROR|}"
          ;;
      esac
    done
    if [ "${REMAINING}" -gt 0 ]; then
      sleep "${POLL_INTERVAL}"
    fi
  done
  exit 0
fi

# --- 检查模式（--check）：POST /api/steer/check（监督者会话复用，plan 22 原始形态；plan 25 从 judge 命名解耦——steer = 监督纠偏） ---
# 会话复用：--check 参数 > env SUPERVISOR_SESSION > 会话文件（第一次 spawn 后记录）
SESSION="${SESSION_ARG}"
if [ -z "${SESSION}" ]; then
  SESSION="${SUPERVISOR_SESSION:-}"
fi
if [ -z "${SESSION}" ] && [ -f "${SESSION_FILE}" ]; then
  SESSION="$(cat "${SESSION_FILE}" 2>/dev/null || true)"
fi

BODY='{}'
if [ -n "${SESSION}" ]; then
  ESC="$(printf '%s' "${SESSION}" | sed 's/\\/\\\\/g; s/"/\\"/g')"
  BODY="{\"session\":\"${ESC}\"}"
fi

RES="$(curl -s -m 320 -X POST "${BASE_URL}/api/steer/check" -H 'Content-Type: application/json' -d "${BODY}" 2>/dev/null)"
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

# 会话复用：第一次 spawn（无 session 记录）→ 把 steer_session 持久化到文件（单实例，壳会话不堆积）
if [ -z "${SESSION}" ]; then
  NEW_SESSION="$(printf '%s' "${RES}" | node -e "
let d='';
process.stdin.on('data', c => d += c);
process.stdin.on('end', () => {
  try { console.log(JSON.parse(d).data.steer_session || ''); }
  catch { console.log(''); }
});
" 2>/dev/null)"
  if [ -n "${NEW_SESSION}" ]; then
    mkdir -p "$(dirname "${SESSION_FILE}")"
    printf '%s' "${NEW_SESSION}" > "${SESSION_FILE}"
  fi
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
