/* edge_harness web UI: the pure logic (no DOM, no network). Used by app.js in the browser and by
   tests/js/edge_harness_web.test.js under node. */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- state
  function initialState() {
    return { seq: -1, history: [], current: null, confirms: [], busy: false, status: null, alerts: [],
      resumed: null, held: null, session: null };
  }

  function newTurn(user) {
    return { user: user || "", answer: null, error: null, streamed: "", items: [], progress: null, nextId: 0 };
  }

  function findTool(turn, callId) {
    for (let i = turn.items.length - 1; i >= 0; i--) {
      if (turn.items[i].type === "tool" && turn.items[i].call_id === callId) return turn.items[i];
    }
    return null;
  }

  function newTool(turn, ev, now) {
    const card = {
      type: "tool", id: "tool-" + ev.call_id, call_id: ev.call_id, name: ev.name || "", args: ev.args || {},
      risk: ev.risk || "", status: "running", result: null, images: [], started: now == null ? null : now,
      seconds: null, round: ev.round,
    };
    turn.items.push(card);
    return card;
  }

  function openSegment(turn, kind, round) {
    for (let i = turn.items.length - 1; i >= 0; i--) {
      const it = turn.items[i];
      if (it.type === kind && it.round === round && !it.done) return it;
    }
    const seg = { type: kind, id: kind + "-" + round + "-" + (turn.nextId++), round: round, text: "", done: false };
    turn.items.push(seg);
    return seg;
  }

  // One timeline event into one turn (the events a snapshot replays and the live ones).
  function applyTurnEvent(turn, ev, now) {
    switch (ev.event) {
      case "segment_start":
        if (ev.kind === "thinking" || ev.kind === "text") openSegment(turn, ev.kind, ev.round);
        break;
      case "segment_delta":
        if (ev.kind === "thinking" || ev.kind === "text") openSegment(turn, ev.kind, ev.round).text += ev.text_delta || "";
        break;
      case "segment_end":
        if (ev.kind === "thinking" || ev.kind === "text") {
          const seg = openSegment(turn, ev.kind, ev.round);
          if (typeof ev.final_text === "string" && ev.final_text) seg.text = ev.final_text;
          seg.done = true;
        }
        break;
      case "segment_discard":
        turn.items = turn.items.filter((it) => it.round !== ev.round);
        break;
      case "tool_call_pending":
        if (!findTool(turn, ev.call_id)) newTool(turn, ev, now);
        break;
      case "tool_call_resolved": {
        const card = findTool(turn, ev.call_id) || newTool(turn, ev, now);
        card.status = ev.status || "done";
        card.result = ev.result == null ? "" : String(ev.result);
        if (card.started != null && now != null) card.seconds = Math.round((now - card.started) / 100) / 10;
        break;
      }
      case "tool_call_image": {
        const card = findTool(turn, ev.call_id);
        if (card && ev.image) card.images.push(ev.image);
        break;
      }
      case "turn_progress":
        turn.progress = { phase: ev.phase, elapsed_s: ev.elapsed_s, tools: ev.tools || [], at: now == null ? null : now };
        break;
      case "turn_error":
        turn.error = ev.message;
        break;
      case "text":
        turn.streamed += ev.delta || "";
        break;
      case "text_reset":
        turn.streamed = "";
        break;
      default:
        break;
    }
  }

  // A snapshot's events carry the server's time `t` (seconds); the card clocks are rebuilt from the distances
  // between them, anchored at the browser's own `now` (the two clocks may differ).
  function buildTurn(raw, snapT, now) {
    const turn = newTurn(raw.user);
    turn.answer = raw.answer == null ? null : raw.answer;
    turn.error = raw.error == null ? null : raw.error;
    turn.streamed = raw.streamed || "";
    turn.restored = !!raw.restored;
    (raw.events || []).forEach((e) => {
      const timed = typeof e.t === "number" && typeof snapT === "number" && now != null;
      applyTurnEvent(turn, e, timed ? now - (snapT - e.t) * 1000 : null);
    });
    return turn;
  }

  // A tool card is "confirming" exactly while a confirmation for its call is open.
  function syncConfirms(state) {
    const open = new Set(state.confirms.map((c) => c.call_id));
    const turn = state.current;
    if (!turn) return;
    turn.items.forEach((it) => {
      if (it.type !== "tool") return;
      if (open.has(it.call_id) && (it.status === "running" || it.status === "confirming")) it.status = "confirming";
      else if (it.status === "confirming") it.status = "running";
    });
  }

  // reduce(state, event[, now]) -> state. It changes `state` in place and returns it. An event numbered at or
  // below the last seen number is dropped: the server subscribes before it takes the snapshot.
  function reduce(state, ev, now) {
    if (now === undefined) now = Date.now();
    if (ev.event === "snapshot") {
      const s = initialState();
      s.seq = ev.seq == null ? -1 : ev.seq;
      s.history = (ev.history || []).map((h) => buildTurn(h, ev.t, now));
      s.current = ev.current ? buildTurn(ev.current, ev.t, now) : null;
      s.confirms = (ev.pending || []).map((p) => Object.assign({}, p));
      s.busy = !!ev.busy;
      s.status = ev.status || null;
      s.resumed = ev.resumed || null;
      s.held = ev.held || null;
      s.session = ev.session || null;
      syncConfirms(s);
      return s;
    }
    if (ev.seq != null && ev.seq <= state.seq) return state;
    if (ev.seq != null) state.seq = ev.seq;
    switch (ev.event) {
      case "turn_start":
        state.current = newTurn(ev.user);
        state.busy = true;
        break;
      case "confirm_request":
        if (!state.confirms.some((c) => c.id === ev.id)) state.confirms.push(Object.assign({}, ev));
        break;
      case "confirm_resolved":
        state.confirms = state.confirms.filter((c) => c.id !== ev.id);
        break;
      case "alert":
        state.alerts.push(ev.message);
        if (state.alerts.length > 5) state.alerts.shift();
        break;
      case "turn_done":
        if (state.current) {
          state.current.answer = ev.answer == null ? null : ev.answer;
          if (ev.error) state.current.error = ev.error;
          state.current.progress = null;
          state.current.items.forEach((it) => {
            if (it.type === "tool" && (it.status === "running" || it.status === "confirming")) it.status = "error";
            if (it.type !== "tool") it.done = true;
          });
          state.history.push(state.current);
          state.current = null;
        }
        state.busy = false;
        state.confirms = [];
        break;
      case "reset":
        state.history = [];
        state.alerts = [];
        state.confirms = [];
        state.resumed = state.held = null;
        break;
      default:
        if (state.current) applyTurnEvent(state.current, ev, now);
    }
    syncConfirms(state);
    return state;
  }

  // ---------------------------------------------------------------- what the page says about a state
  // The one line a turn's tool calls fold into. Trouble is named here, so folding never hides it.
  function stepsSummary(turn) {
    const tools = turn.items.filter((it) => it.type === "tool");
    const count = (...statuses) => tools.filter((t) => statuses.includes(t.status)).length;
    const problems = [[count("error"), "failed"], [count("denied"), "denied"], [count("timeout"), "timed out"]]
      .filter((p) => p[0]).map((p) => p[0] + " " + p[1]);
    if (!tools.length) return { text: turn.items.some((it) => it.type === "thinking") ? "Thought" : "", problems: problems };
    const known = tools.filter((t) => t.seconds != null);
    const seconds = known.length ? ", " + known.reduce((a, t) => a + t.seconds, 0).toFixed(1) + " s" : "";
    return { text: tools.length + (tools.length === 1 ? " step" : " steps") + seconds, problems: problems };
  }

  function confirmTitle(name) {
    if (name === "run_command") return "Run this command?";
    if (name === "write_file" || name === "edit_file") return "Change this file?";
    return "Allow " + name + "?";
  }

  // The model menu by server, so that it says where a conversation goes and each entry stays a short name.
  function modelGroups(models) {
    const groups = [];
    models.forEach((m) => {
      const label = m.local ? "This device" : m.server;
      let g = groups.find((x) => x.label === label);
      if (!g) groups.push(g = { label: label, models: [] });
      g.models.push({ name: m.name, label: m.available ? m.name : m.name + " (set " + m.missing + ")", available: m.available });
    });
    return groups;
  }

  function savedWhen(seconds, now) {
    if (num(seconds) == null) return "an earlier session";
    const then = new Date(seconds * 1000), today = new Date(now);
    const time = then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) -
      new Date(then.getFullYear(), then.getMonth(), then.getDate())) / 86400000);
    if (days === 0) return "today, " + time;
    if (days === 1) return "yesterday, " + time;
    return then.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) + ", " + time;
  }

  // A question and the files sent with it (edge_harness/web/uploads.py writes them at its end).
  function splitQuestion(text) {
    const m = /(?:^|\n\n)Attached files:((?:\n- uploads\/[^\n]+)+)$/.exec(text || "");
    if (!m) return { text: text || "", files: [] };
    return { text: text.slice(0, m.index), files: m[1].trim().split("\n").map((l) => l.slice("- uploads/".length)) };
  }

  function isPicture(name) { return /\.(png|jpe?g|webp|gif)$/i.test(name); }

  function fileSize(bytes) {
    if (bytes < 1000) return bytes + " B";
    if (bytes < 1e6) return Math.round(bytes / 1000) + " KB";
    return (bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0) + " MB";
  }

  function deviceName(model) {
    return model && model !== DASH ? model.replace(/^NVIDIA\s+/, "").replace(/\s+(Developer Kit|Dev(elopment)? Kit).*$/i, "") : "";
  }

  // What an empty conversation offers, from what this device reports now: {icon, label, prompt}; no prompt = attach.
  function starters(view, root) {
    const device = view && view.available ? view : null;
    const list = [];
    const full = device && device.disks.find((d) => d.level === "warn");
    if (full) list.push({ icon: "disk", label: "Find out what fills the disk",
      prompt: "The disk " + full.label + " is " + Math.round(full.percent) + "% full. Find the largest folders and files and tell me what could be cleaned up. Do not delete anything." });
    list.push({ icon: "chip", label: "How is this device doing?",
      prompt: "Check the system status and tell me in a few sentences how this device is doing and whether anything needs attention." });
    if (device && (device.containers || []).some((c) => c.running)) list.push({ icon: "box", label: "Are the containers healthy?",
      prompt: "List the containers and check the recent logs of the running ones for errors. Summarise what you find." });
    if (root) list.push({ icon: "folder", label: "What is in \u201c" + baseName(root) + "\u201d?",
      prompt: "Look at the files in the working folder and explain briefly what this is and how it is used." });
    list.push({ icon: "picture", label: "Ask about a file or picture", prompt: null });
    return list.slice(0, 3).concat(list.length > 3 ? list.slice(-1) : []);
  }

  function baseName(path) { return String(path || "").replace(/\/+$/, "").split("/").pop() || "/"; }

  function shortPath(path, home) {
    if (home && path === home) return "Home";
    return home && path.startsWith(home + "/") ? "Home / " + path.slice(home.length + 1).split("/").join(" / ") : path;
  }

  // The list of conversations under "Today", "Yesterday", "Earlier" (it comes sorted, newest first).
  function sessionGroups(sessions, now) {
    const d = new Date(now), day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const groups = [];
    (sessions || []).forEach((s) => {
      const at = s.updated * 1000;
      const name = at >= day ? "Today" : at >= new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime() ? "Yesterday" : "Earlier";
      if (!groups.length || groups[groups.length - 1].name !== name) groups.push({ name: name, sessions: [] });
      groups[groups.length - 1].sessions.push(s);
    });
    return groups;
  }

  // Conversations that finished while another one was on the screen; `unread` is changed in place.
  function noteFinished(before, after, current, unread) {
    const wasBusy = new Set((before || []).filter((s) => s.busy).map((s) => s.id));
    (after || []).forEach((s) => {
      if (s.busy || s.id === current) unread.delete(s.id);
      else if (wasBusy.has(s.id)) unread.add(s.id);
    });
    return unread;
  }

  function sessionState(s, unread) { return s.waiting ? "waiting" : s.busy ? "busy" : unread.has(s.id) ? "unread" : ""; }

  function questions(n) { return n + (n === 1 ? " earlier question" : " earlier questions"); }

  // ---------------------------------------------------------------- text helpers
  function summarizeArgs(args, max) {
    if (max === undefined) max = 80;
    const parts = Object.keys(args || {}).map((k) => {
      const v = args[k];
      const text = typeof v === "string" ? v : JSON.stringify(v);
      return k + ": " + String(text).replace(/\s+/g, " ").trim();
    });
    const line = parts.join(", ");
    return line.length <= max ? line : line.slice(0, Math.max(0, max - 1)) + "…";
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  // C0 control characters (but not \n and \t) and DEL are removed from model text before anything else: the
  // placeholders below use \u0000, so text must never be able to contain it.
  function stripControl(text) {
    return String(text).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "");
  }

  // Inline Markdown on raw text. Everything is escaped first; links (http/https only) and code spans are
  // swapped for placeholders so that no later rule can reach inside an attribute or a code span.
  function inline(raw) {
    const stash = [];
    const hold = (html) => { stash.push(html); return "\u0000" + (stash.length - 1) + "\u0000"; };
    let text = escapeHtml(stripControl(raw));
    text = text.replace(/`([^`\n]+)`/g, (m, code) => hold("<code>" + code + "</code>"));
    text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gi,
      (m, label, url) => hold('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + "</a>"));
    text = text.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, "$1<em>$2</em>");
    return text.replace(/\u0000(\d+)\u0000/g, (m, i) => (Number(i) < stash.length ? stash[Number(i)] : ""));
  }

  function tableCells(line) {
    let s = line.trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|")) s = s.slice(0, -1);
    return s.split("|").map((c) => c.trim());
  }

  const isTableRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes("-");

  // A safe Markdown subset: paragraphs, headings, bold, italic, inline code, code blocks, lists, quotes,
  // tables and http(s) links. Anything else is shown as text.
  function renderMarkdown(text) {
    const lines = stripControl(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*$/.test(line)) { i++; continue; }
      const fence = line.match(/^\s*```(.*)$/);
      if (fence) {
        const body = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
        i++;
        out.push("<pre><code>" + escapeHtml(body.join("\n")) + "\n</code></pre>");
        continue;
      }
      const head = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
      if (head) { out.push("<h" + head[1].length + ">" + inline(head[2]) + "</h" + head[1].length + ">"); i++; continue; }
      if (line.includes("|") && i + 1 < lines.length && isTableRule(lines[i + 1])) {
        const header = tableCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && !/^\s*$/.test(lines[i])) rows.push(tableCells(lines[i++]));
        out.push("<table><thead><tr>" + header.map((c) => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" +
          rows.map((r) => "<tr>" + header.map((_, k) => "<td>" + inline(r[k] || "") + "</td>").join("") + "</tr>").join("") +
          "</tbody></table>");
        continue;
      }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d+[.)]\s+/.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) && /^\s*\d+[.)]\s+/.test(lines[i]) === ordered) {
          items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
        }
        const tag = ordered ? "ol" : "ul";
        out.push("<" + tag + ">" + items.map((t) => "<li>" + inline(t) + "</li>").join("") + "</" + tag + ">");
        continue;
      }
      if (/^\s*>/.test(line)) {
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
        out.push("<blockquote>" + quote.map(inline).join("<br>") + "</blockquote>");
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
      const para = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^\s*```/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i]) &&
             !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) && !/^\s*>/.test(lines[i]) &&
             !(lines[i].includes("|") && i + 1 < lines.length && isTableRule(lines[i + 1]))) {
        para.push(lines[i++]);
      }
      if (!para.length) para.push(lines[i++]);
      out.push("<p>" + para.map(inline).join("<br>") + "</p>");
    }
    return out.join("");
  }

  // ---------------------------------------------------------------- device panel
  const DASH = "\u2014";
  const WARN_PERCENT = 85;
  const WARN_CELSIUS = 80;

  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function level(percent, limit) { return percent == null ? "none" : percent >= limit ? "warn" : "ok"; }
  function fixed(v, digits) { return num(v) == null ? DASH : v.toFixed(digits); }

  function usageBar(key, label, usage) {
    if (!usage) return { key: key, label: label, percent: null, level: "none", text: DASH };
    const percent = num(usage.percent);
    const used = num(usage.used_gib), total = num(usage.total_gib);
    const text = total === 0 ? "none" : used == null || total == null ? DASH : fixed(used, 1) + " / " + fixed(total, 1) + " GiB";
    return { key: key, label: label, percent: percent, level: level(percent, WARN_PERCENT), text: text };
  }

  // The data of GET /api/device as what the panel shows: strings and levels ("ok", "warn", "none" = unknown),
  // a dash wherever the machine did not report a value. No DOM here (app.js draws it).
  function deviceView(d) {
    if (!d || d.available === false) return { available: false };
    const cpu = d.cpu || null, gpu = d.gpu || null;
    const cpuPercent = cpu ? num(cpu.percent) : null, gpuPercent = gpu ? num(gpu.percent) : null;
    const bars = [
      { key: "gpu", label: "GPU", percent: gpuPercent, level: level(gpuPercent, WARN_PERCENT),
        text: gpu && num(gpu.mhz) != null ? Math.round(gpu.mhz) + " MHz" : DASH },
      { key: "cpu", label: "CPU", percent: cpuPercent, level: level(cpuPercent, WARN_PERCENT),
        text: cpu && num(cpu.max_mhz) != null ? Math.round(cpu.max_mhz) + " MHz" : DASH },
      usageBar("memory", "Memory", d.memory),
    ];
    if (d.swap && d.swap.total_gib !== 0) bars.push(usageBar("swap", "Swap", d.swap));
    const temps = (d.temperatures || []).map((t) => {
      const c = num(t.celsius);
      return { name: t.name, text: c == null ? DASH : c.toFixed(1) + " \u00b0C", level: c == null ? "none" : c >= WARN_CELSIUS ? "warn" : "ok" };
    });
    const rails = (d.power || []).map((p) => ({ name: p.name, watts: num(p.watts), text: fixed(p.watts, 1) + " W" }));
    const known = rails.filter((r) => r.watts != null);
    const session = d.session || {};
    const disks = (d.disks || []).map((k) => Object.assign(usageBar("disk", k.mount, k), { label: k.mount }));
    const celsius = (d.temperatures || []).filter((t) => num(t.celsius) != null);
    const hottest = celsius.reduce((a, t) => (a == null || t.celsius > a.celsius ? t : a), null);
    const mem = d.memory || {};
    const memKnown = num(mem.used_gib) != null && num(mem.total_gib) != null;
    // A busy GPU or CPU is this machine doing its work; what fills up or overheats needs somebody.
    const attention = bars.filter((b) => b.key === "memory" || b.key === "swap").concat(disks.map((k) => Object.assign({}, k, { label: "Disk " + k.label })))
      .filter((b) => b.level === "warn").map((b) => ({ label: b.label, text: Math.round(b.percent) + "% full" }))
      .concat(celsius.filter((t) => t.celsius >= WARN_CELSIUS).map((t) => ({ label: t.name, text: t.celsius.toFixed(1) + " \u00b0C" })));
    return {
      available: true,
      attention: attention,
      memory: { free: memKnown ? (mem.total_gib - mem.used_gib).toFixed(1) : DASH, total: fixed(mem.total_gib, 1), used: fixed(mem.used_gib, 1),
        percent: num(mem.percent), level: level(num(mem.percent), WARN_PERCENT) },
      hottest: hottest ? hottest.celsius.toFixed(1) + " \u00b0C" : DASH,
      model: d.model || DASH, l4t: d.l4t || DASH, powerMode: d.power_mode || DASH, uptime: d.uptime || DASH,
      bars: bars, temps: temps, rails: rails,
      totalPower: known.length ? known.reduce((a, r) => a + r.watts, 0).toFixed(1) + " W" : DASH,
      disks: disks,
      containers: d.containers == null ? null : d.containers.map((c) => ({ name: c.name, image: c.image || "", status: c.status || "", running: !!c.running })),
      session: [["Tool calls", session.tool_calls], ["Confirmations", session.confirmations], ["Denied", session.denied]]
        .map((p) => ({ label: p[0], value: num(p[1]) == null ? DASH : String(p[1]) })),
    };
  }

  // Any 401 means the access code is no longer valid (the server restarted with a new one): onLost runs once,
  // and everything that polls checks `lost` first, so a stale cookie is not sent again and again.
  function accessGuard(onLost) {
    const guard = {
      lost: false,
      check: function (status) {
        if (status !== 401) return false;
        if (!guard.lost) { guard.lost = true; onLost(); }
        return true;
      },
    };
    return guard;
  }

  const api = { initialState, reduce, summarizeArgs, renderMarkdown, escapeHtml, deviceView, accessGuard, stepsSummary, confirmTitle, modelGroups,
    savedWhen, questions, baseName, shortPath, sessionGroups, noteFinished, sessionState,
    splitQuestion, isPicture, fileSize, deviceName, starters };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.EdgeHarnessLogic = api;
})(typeof window !== "undefined" ? window : globalThis);
