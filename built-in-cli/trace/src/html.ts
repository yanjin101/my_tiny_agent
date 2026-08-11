/**
 * built-in-cli/trace/src/html.ts — 自包含单文件 HTML 渲染
 *
 * 人读的决策链路视图：span 树可视化（层级缩进 + 折叠/展开 + 错误红标 + 耗时 + 决策载荷）。
 * 输出为自包含单文件（内联 CSS/JS + span 树 JSON 注入，前端渲染），无外部依赖。
 */

import type { SpanTreeNode, TraceSummary } from "./types.ts";

/**
 * 生成自包含 HTML 页面
 * @param traceId  traceId（展示用）
 * @param summary  trace 摘要（ls 的汇总字段）
 * @param tree     重建后的 span 树
 */
export function renderHtml(traceId: string, summary: TraceSummary, tree: SpanTreeNode[]): string {
  // JSON 内联需转义 </script> 防闭合（本地数据，防御性处理）
  const treeJson = JSON.stringify(tree).replace(/</g, "\\u003c");
  const started = new Date(summary.startedAt).toISOString();
  const title = `Trace ${traceId}`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<style>
  :root { --bg:#0f1115; --fg:#e6e6e6; --muted:#8b93a3; --accent:#4f9cff; --ok:#3fb950; --err:#f85149; --pend:#d29922; --border:#2a2f3a; --code-bg:#161b22; --card:#12151c; --warn:#d29922; }
  * { box-sizing: border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--fg); font:14px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif; }
  header { margin-bottom:20px; }
  header h1 { font-size:20px; margin:0 0 6px; }
  header .meta { color:var(--muted); font-size:13px; }
  header .meta code { background:var(--code-bg); padding:1px 6px; border-radius:4px; color:var(--accent); }
  /* 小白摘要区（分层读者，specs/trace.md） */
  .report { margin:0 0 28px; }
  .report h2 { font-size:15px; margin:0 0 10px; color:var(--accent); }
  .report .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:10px; margin-bottom:14px; }
  .report .card { background:var(--card); border-radius:8px; padding:10px 14px; }
  .report .card .k { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.04em; }
  .report .card .v { font-size:15px; font-weight:600; margin-top:2px; word-break:break-all; }
  .report .card .v.err { color:var(--err); }
  .report .card .v.ok { color:var(--ok); }
  .conclusion { background:rgba(248,81,73,.07); border:1px solid rgba(248,81,73,.35); border-radius:8px; padding:12px 16px; margin-bottom:14px; }
  .conclusion.ok { background:rgba(63,185,80,.07); border-color:rgba(63,185,80,.35); }
  .conclusion h3 { margin:0 0 8px; font-size:14px; color:var(--fg); }
  .conclusion .badge { font-size:12px; padding:2px 10px; border-radius:10px; margin-right:8px; }
  .badge.bad { background:rgba(248,81,73,.2); color:var(--err); }
  .badge.good { background:rgba(63,185,80,.2); color:var(--ok); }
  .conclusion pre { margin:8px 0 0; white-space:pre-wrap; word-break:break-all; font-family:ui-monospace,Consolas,monospace; font-size:12px; color:#c9d1d9; background:var(--code-bg); padding:10px 12px; border-radius:6px; }
  .report details { background:var(--card); border-radius:8px; padding:8px 14px; margin-bottom:8px; }
  .report details summary { cursor:pointer; color:var(--muted); font-size:13px; }
  .report details .body { margin-top:8px; font-size:13px; }
  .report details ul { list-style:disc; padding-left:20px; margin:4px 0; }
  .report details .reasoning { white-space:pre-wrap; word-break:break-all; color:var(--muted); font-size:12px; }
  .section-divider { border:none; border-top:1px solid var(--border); margin:0 0 20px; }
  ul { list-style:none; margin:0; padding:0; }
  ul.children { margin-left:20px; border-left:1px solid var(--border); padding-left:12px; }
  li { margin:4px 0; }
  .branch > details > summary { cursor:pointer; }
  .summary-line { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:6px 8px; border-radius:6px; background:#12151c; }
  li:hover > details > summary .summary-line, li.leaf:hover .summary-line { background:#171b24; }
  .dot { width:8px; height:8px; border-radius:50%; display:inline-block; flex:0 0 auto; }
  .dot.ok { background:var(--ok); } .dot.err { background:var(--err); } .dot.pend { background:var(--pend); }
  .name { font-weight:600; font-family:ui-monospace,Consolas,monospace; }
  .badge { font-size:11px; padding:1px 6px; border-radius:10px; background:#232936; color:var(--muted); }
  .badge.kind { background:#1f2b3d; color:var(--accent); }
  .badge.err { background:rgba(248,81,73,.15); color:var(--err); }
  .payload { color:var(--muted); font-size:13px; }
  .dur { color:var(--muted); font-size:12px; margin-left:auto; }
  .st { font-size:11px; color:var(--muted); text-transform:uppercase; }
  .node-err .summary-line { background:rgba(248,81,73,.08); }
  .details { padding:10px 12px; margin:4px 0 4px 8px; background:var(--code-bg); border-radius:6px; }
  .details table { border-collapse:collapse; width:100%; }
  .details td { padding:3px 10px 3px 0; vertical-align:top; border-bottom:1px solid var(--border); font-size:13px; }
  .details td:first-child { color:var(--muted); white-space:nowrap; width:110px; }
  .details pre { margin:0; white-space:pre-wrap; word-break:break-all; font-family:ui-monospace,Consolas,monospace; font-size:12px; color:#c9d1d9; }
  .err-text { color:var(--err); }
  footer { margin-top:24px; color:var(--muted); font-size:12px; }
  summary::-webkit-details-marker { color:var(--muted); }
</style>
</head>
<body>
<header>
  <h1>🔎 ${escapeHtml(title)}</h1>
  <div class="meta">
    sessionId: <code>${escapeHtml(summary.sessionId ?? "-")}</code> ·
    span 数: ${summary.spanCount} ·
    开始: ${escapeHtml(started)} ·
    总耗时: ${formatDuration(summary.durationMs)}
  </div>
</header>
<section class="report" id="report" hidden></section>
<hr class="section-divider">
<ul id="trace-tree"></ul>
<footer>mypi-trace 生成 · 自包含单文件，可离线打开 · 顶部为结论摘要，下方为决策链路</footer>
<script>
(function () {
  const TREE = ${treeJson};

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtDur(ms) {
    if (ms === undefined || ms === null) return "-";
    if (ms < 1000) return ms + " ms";
    if (ms < 60000) return (ms / 1000).toFixed(1) + " s";
    return Math.floor(ms / 60000) + "m " + Math.round((ms % 60000) / 1000) + "s";
  }

  // ---- 小白摘要区（分层读者）：从 run 根 span attrs 渲染（壳会话一次 run()）----
  function renderReport() {
    const roots = TREE.filter(function (n) { return n.span.kind === "run"; });
    if (roots.length === 0) return; // 纯内部链路 → 优雅降级
    const a = roots[0].span.attrs;
    const hasConcl = typeof a.conclusion === "string" && a.conclusion.length > 0;
    const hasUpgrades = Array.isArray(a.upgrades) && a.upgrades.length > 0;
    const hasReasoning = typeof a.reasoning === "string" && a.reasoning.length > 0;

    const cards = [];
    if (typeof a.workflowRef === "string") cards.push(card("workflow", esc(a.workflowRef)));
    if (typeof a.stage === "string") cards.push(card("完成阶段", esc(a.stage)));
    if (typeof a.toolCount === "number") cards.push(card("工具调用", a.toolCount));
    if (typeof a.subagentType === "string") cards.push(card("执行者", esc(a.subagentType)));

    const conclIsErr = hasConcl && /存在报错|error|失败|❌|Parse error/i.test(a.conclusion);
    let html = '<h2>📋 任务结论</h2><div class="cards">' + cards.join("") + "</div>";
    if (hasConcl) {
      html += '<div class="conclusion' + (conclIsErr ? "" : " ok") + '">' +
        '<h3><span class="badge ' + (conclIsErr ? "bad" : "good") + '">' + (conclIsErr ? "存在报错" : "正常") + '</span>小脑结论</h3>' +
        "<pre>" + esc(a.conclusion) + "</pre></div>";
    }
    if (hasUpgrades) {
      html += "<details><summary>⚠ " + a.upgrades.length + " 次升级请求（小脑无法自行处理，请求大脑介入）</summary><div class='body'><ul>";
      for (const u of a.upgrades) {
        html += "<li>L" + esc(u.level) + " " + esc(u.state) + " — " + esc(u.reason) + (u.stage ? "（阶段 " + esc(u.stage) + "）" : "") + "</li>";
      }
      html += "</ul></div></details>";
    }
    if (hasReasoning) {
      html += "<details><summary>💭 小脑推理过程（最终判断）</summary><div class='body'><div class='reasoning'>" + esc(a.reasoning) + "</div></div></details>";
    }
    document.getElementById("report").innerHTML = html;
    document.getElementById("report").hidden = false;
  }

  function card(k, v) {
    return '<div class="card"><div class="k">' + k + '</div><div class="v">' + v + "</div></div>";
  }

  function statusDot(st) {
    const cls = st === "error" ? "err" : st === "pending" ? "pend" : "ok";
    return '<span class="dot ' + cls + '" title="' + esc(st) + '"></span>';
  }

  function details(node) {
    const s = node.span;
    const rows = [];
    rows.push(tr("spanId", esc(s.spanId)));
    rows.push(tr("parentSpanId", esc(s.parentSpanId ?? "-")));
    rows.push(tr("kind", esc(s.kind)));
    rows.push(tr("status", esc(s.status)));
    rows.push(tr("startedAt", esc(new Date(s.startedAt).toISOString())));
    if (s.endedAt !== undefined) rows.push(tr("endedAt", esc(new Date(s.endedAt).toISOString())));
    if (s.duration !== undefined) rows.push(tr("duration", s.duration + " ms"));
    if (s.errorMessage) rows.push('<tr><td>error</td><td class="err-text">' + esc(s.errorMessage) + "</td></tr>");
    const keys = Object.keys(s.attrs);
    if (keys.length) rows.push(tr("attrs", "<pre>" + esc(JSON.stringify(s.attrs, null, 2)) + "</pre>"));
    return '<div class="details"><table>' + rows.join("") + "</table></div>";
  }

  function tr(k, v) { return "<tr><td>" + k + "</td><td>" + v + "</td></tr>"; }

  function summary(node) {
    const s = node.span;
    const dur = s.duration !== undefined ? s.duration + " ms" : "-";
    let payload = "";
    if (s.kind === "tool") {
      const name = s.attrs.toolName ?? "";
      const isErr = s.attrs.isError === true;
      const preview = typeof s.attrs.resultPreview === "string" ? s.attrs.resultPreview : "";
      payload = esc(name) + (isErr ? ' <span class="badge err">ERROR</span>' : "") + (preview ? " → " + esc(preview.slice(0, 60)) : "");
    } else if (s.kind === "round") {
      // 一轮循环（迭代级，trace hook 根）：toolCount/tokens 汇总
      const extra = [];
      if (typeof s.attrs.toolCount === "number") extra.push(s.attrs.toolCount + " 工具");
      if (typeof s.attrs.tokens === "number") extra.push(s.attrs.tokens + " tokens");
      payload = (extra.length ? "(" + extra.join(", ") + ")" : "") +
        ' <span class="badge kind">引擎</span>';
    } else if (s.kind === "run") {
      // 壳会话一次 run()（交互级，TraceRecorder 根）：workflowRef/stage/工具数/升级数
      const extra = [];
      if (typeof s.attrs.workflowRef === "string") extra.push("workflow: " + s.attrs.workflowRef);
      if (typeof s.attrs.stage === "string") extra.push("stage: " + s.attrs.stage);
      if (typeof s.attrs.toolCount === "number") extra.push(s.attrs.toolCount + " 工具");
      const ups = s.attrs.upgrades;
      if (Array.isArray(ups) && ups.length > 0) extra.push(ups.length + " 升级");
      payload = (extra.length ? "(" + extra.join(", ") + ")" : "") +
        ' <span class="badge kind">小脑</span>';
    }
    return (
      statusDot(s.status) +
      '<span class="name">' + esc(s.name) + "</span>" +
      '<span class="badge kind">' + esc(s.kind) + "</span>" +
      (payload ? '<span class="payload">' + payload + "</span>" : "") +
      '<span class="dur">' + dur + "</span>" +
      '<span class="st">' + esc(s.status) + "</span>"
    );
  }

  function render(node) {
    const s = node.span;
    const hasChildren = node.children.length > 0;
    const errCls = s.status === "error" ? " node-err" : "";
    const line = '<div class="summary-line">' + summary(node) + "</div>";
    const body = details(node);
    if (!hasChildren) {
      return '<li class="leaf' + errCls + '">' + line + body + "</li>";
    }
    return (
      '<li class="branch' + errCls + '">' +
      "<details" + (s.status === "error" ? " open" : "") + ">" +
      "<summary>" + line + "</summary>" + body +
      '<ul class="children">' + node.children.map(function (c) { return render(c); }).join("") + "</ul>" +
      "</details></li>"
    );
  }

  document.getElementById("trace-tree").innerHTML = TREE.map(function (n) { return render(n); }).join("");
  renderReport(); // 小白摘要区（分层读者）——无 run 根时优雅降级
})();
</script>
</body>
</html>
`;
}

/** HTML 转义（服务端生成 HTML 时的防注入） */
function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
      default: return c;
    }
  });
}

/** 人类可读时长（服务端 header 用；前端 JS 有 fmtDur 副本） */
function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}
