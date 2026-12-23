// Pure logic of Studio's AI Support sidebar and draft layer (AI Support phase 4,
// docs/superpowers/specs/2026-12-02-ai-support-assistant-design.md §5); the DOM lives in ai_support.js.
// Tested with node (tests/js/ai_support_logic.test.js). Everything that ends up in the page as HTML goes
// through escapeHtml(): answers, tool arguments, node names and parameters, check messages.
(function (root) {
  'use strict';

  const TOOL_ARGS_CHARS = 160;
  const PRESET_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,79}$/;     // nano_llm/ai_support/draft.py NAME_RE
  const NOT_PARAMS = new Set(['name', 'type', 'connections', 'init_kwargs']);
  const LIVE_ORDER = ['flowed', 'linked', 'waiting', 'broken', 'not_exercised'];

  function escapeHtml(text) {
    return String(text === undefined || text === null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---- chat --------------------------------------------------------------------------------------
  function emptyChat() {
    return {messages: [], pendingConfirm: null, busy: false};
  }

  function lastOpenAssistant(messages) {
    const last = messages[messages.length - 1];
    return last && last.role === 'assistant' && !last.done ? last : null;
  }

  function withLast(state, message, extra) {
    const messages = state.messages.slice(0, -1);
    messages.push(message);
    return Object.assign({}, state, {messages}, extra || {});
  }

  function withNew(state, message, extra) {
    return Object.assign({}, state, {messages: state.messages.concat([message])}, extra || {});
  }

  function toolLine(name, args) {
    let text;
    try { text = typeof args === 'string' ? args : JSON.stringify(args || {}); } catch (e) { text = String(args); }
    if (text.length > TOOL_ARGS_CHARS) text = text.slice(0, TOOL_ARGS_CHARS) + '…';
    return `${name}(${text})`;
  }

  // One server event (or a local one: "user", "confirm_answered") -> a new state; the old one is not changed,
  // and messages that did not change stay the same objects (a long answer arrives as many small deltas).
  function reduceChat(state, ev) {
    state = state || emptyChat();
    const open = lastOpenAssistant(state.messages);
    switch (ev && ev.event) {
      case 'user':
        return withNew(state, {role: 'user', text: String(ev.text || ''), done: true}, {busy: true});
      case 'text':
        if (open) return withLast(state, Object.assign({}, open, {text: open.text + (ev.delta || '')}), {busy: true});
        return withNew(state, {role: 'assistant', text: String(ev.delta || ''), done: false}, {busy: true});
      case 'text_reset':
        return open ? withLast(state, Object.assign({}, open, {text: ''})) : state;
      case 'tool_call_pending':
        // the words before a tool call are finished: the next text is a new message
        if (open) state = withLast(state, Object.assign({}, open, {done: true}));
        return withNew(state, {role: 'tool', text: toolLine(ev.name, ev.args), done: true, status: 'running',
                               callId: ev.call_id}, {busy: true});
      case 'tool_call_resolved': {
        const i = state.messages.findIndex(m => m.role === 'tool' && m.callId === ev.call_id);
        if (i < 0) return state;
        const messages = state.messages.slice();
        messages[i] = Object.assign({}, messages[i], {status: ev.status});
        return Object.assign({}, state, {messages});
      }
      case 'turn_end': {
        let next = state;
        const text = ev.text === null || ev.text === undefined ? null : String(ev.text);
        if (open) next = withLast(next, Object.assign({}, open, {text: text !== null ? text : open.text, done: true}));
        else if (text) next = withNew(next, {role: 'assistant', text, done: true});
        if (ev.error) next = withNew(next, {role: 'alert', text: `The answer stopped: ${ev.error}`, done: true});
        return Object.assign({}, next, {busy: false, pendingConfirm: null});
      }
      case 'confirm_request':
        return Object.assign({}, state, {pendingConfirm: {id: ev.id, summary: String(ev.summary || '')}});
      case 'confirm_answered':
        return state.pendingConfirm && state.pendingConfirm.id === ev.id
          ? Object.assign({}, state, {pendingConfirm: null}) : state;
      case 'alert':
        return withNew(state, {role: 'alert', text: String(ev.message || ''), done: true});
      case 'reset':
        return Object.assign(emptyChat(), state.since !== undefined ? {since: state.since} : {});
      default:
        return state;
    }
  }

  // The service's /state after a page reload: the finished turns, and whether one is still running.
  function fromState(server) {
    server = server || {};
    const messages = (server.history || []).map(h => ({role: h.role === 'user' ? 'user' : 'assistant',
                                                       text: String(h.text || ''), done: true}));
    const pending = server.pending_confirm;
    return {messages, pendingConfirm: pending ? {id: pending.id, summary: String(pending.summary || '')} : null,
            busy: !!server.busy, since: server.next_event || 0};
  }

  function renderMarkdownFn() {
    if (typeof root.renderMarkdown === 'function') return root.renderMarkdown;
    if (typeof module !== 'undefined' && typeof require === 'function') return require('./markdown.js').renderMarkdown;
    return null;
  }

  // Already escaped HTML for one message. markdown.js expects escaped input (newlines as <br/>) and only adds
  // its own fixed tags around it.
  function renderMessageHtml(message) {
    const escaped = escapeHtml(message && message.text).replace(/\n/g, '<br/>');
    if (message && message.role === 'assistant') {
      const md = renderMarkdownFn();
      if (md) return md(escaped);
    }
    return escaped;
  }

  // ---- draft layer -------------------------------------------------------------------------------
  function draftGraph(preset, io) {
    const plugins = (preset && preset.plugins) || [];
    const usedIn = {}, usedOut = {}, wires = [];
    for (const p of plugins) {
      for (const c of p.connections || []) {
        const w = {from: p.name, output: Number(c.output || 0), to: c.to, input: Number(c.input || 0)};
        wires.push(w);
        usedOut[p.name] = Math.max(usedOut[p.name] || 0, w.output + 1);
        usedIn[w.to] = Math.max(usedIn[w.to] || 0, w.input + 1);
      }
    }
    const nodes = plugins.map((p, i) => {
      const known = (io || {})[p.type];
      const params = {};
      for (const [k, v] of Object.entries(p)) if (!NOT_PARAMS.has(k) && !k.startsWith('layout_')) params[k] = v;
      const layout = p.layout_node || {};
      return {
        name: p.name, type: p.type,
        x: Number.isFinite(layout.x) ? layout.x : 40 + i * 260, y: Number.isFinite(layout.y) ? layout.y : 40,
        inputs: Math.max(known ? known.inputs : 1, usedIn[p.name] || 0, 1),
        outputs: Math.max(known ? known.outputs : 1, usedOut[p.name] || 0),
        params,
      };
    });
    return {nodes, wires};
  }

  // Escaped text for a node's hover title (it goes into Drawflow's node HTML).
  function paramsTitle(node) {
    const lines = [node.type];
    for (const [k, v] of Object.entries(node.params || {})) {
      let text;
      try { text = JSON.stringify(v); } catch (e) { text = String(v); }
      lines.push(`${k}: ${text && text.length > 200 ? text.slice(0, 200) + '…' : text}`);
    }
    return escapeHtml(lines.join('\n'));
  }

  function nodeStatus(checks, live, names) {
    const status = {};
    for (const n of names || []) status[n] = 'ok';
    for (const p of (checks && checks.problems) || []) {
      if (p.level === 'error') status[p.node] = 'error';
      else if (p.level === 'warning' && status[p.node] !== 'error') status[p.node] = 'warning';
    }
    for (const w of (live && live.wires) || []) {
      if (w.result === 'broken') { status[w.src] = 'error'; status[w.dst] = 'error'; }
    }
    return status;
  }

  function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
  }

  // Rows of the Checks block: one title row per check (sub: false), then its problems (sub: true).
  function checksRows(checks, live, progress) {
    if (!checks || checks.empty) return [{level: 'info', text: 'Nothing to check yet: the draft is empty.', sub: false}];
    const rows = [];
    for (const [n, title] of [[1, 'Check 1 (nodes and parameters)'], [2, 'Check 2 (wiring)']]) {
      const mine = (checks.problems || []).filter(p => p.check === n);
      const errors = mine.filter(p => p.level === 'error').length, warnings = mine.length - errors;
      const counts = [errors ? plural(errors, 'error') : '', warnings ? plural(warnings, 'warning') : '']
        .filter(Boolean).join(', ');
      rows.push({level: errors ? 'error' : warnings ? 'warning' : 'ok', text: `${title}: ${counts || 'passed'}`, sub: false});
      for (const p of mine) rows.push({level: p.level, text: `${p.node}: ${p.message}`, sub: true});
    }
    if (progress) {
      rows.push({level: 'running', text: `Check 3 (run in Studio): running - ${progress}`, sub: false});
      return rows;
    }
    if (!live) {
      rows.push({level: 'info', text: 'Check 3 (run in Studio): Not run yet', sub: false});
      return rows;
    }
    const counts = {};
    for (const w of live.wires || []) counts[w.result] = (counts[w.result] || 0) + 1;
    const summary = LIVE_ORDER.filter(k => counts[k]).map(k => `${counts[k]} ${k.replace('_', ' ')}`).join(', ');
    rows.push({level: live.ok ? 'ok' : 'error', text: `Check 3 (run in Studio): ${summary || 'no wires'}`, sub: false});
    for (const w of live.wires || []) {
      if (w.result === 'broken') {
        rows.push({level: 'error', text: `${w.src}.${w.out} → ${w.dst}.${w.inp}: broken${w.why ? ' - ' + w.why : ''}`, sub: true});
      }
    }
    for (const e of live.errors || []) rows.push({level: 'error', text: String(e), sub: true});
    for (const n of live.notes || []) rows.push({level: 'info', text: String(n), sub: true});
    return rows;
  }

  // One line for the collapsed Checks block: is the draft ready, and if not, why.
  function checksVerdict(checks, live, progress) {
    if (progress) return {level: 'running', text: `Check 3 running: ${progress}`};
    if (!checks || checks.empty) return {level: 'info', text: 'No draft yet'};
    const problems = checks.problems || [];
    const errors = problems.filter(p => p.level === 'error').length, warnings = problems.length - errors;
    if (errors) return {level: 'error', text: `${plural(errors, 'problem')} to fix - AI Support should fix them`};
    const liveBroken = live && !live.ok;
    if (liveBroken) return {level: 'error', text: 'Check 3 found a problem - see below'};
    const w = warnings ? ` with ${plural(warnings, 'warning')}` : '';
    if (live) return {level: warnings ? 'warning' : 'ok', text: warnings ? `All checks passed${w}` : 'All checks passed'};
    return {level: warnings ? 'warning' : 'ok', text: `Checks 1-2 passed${w}; check 3 not run`};
  }

  const CHECKS_HELP = [
    '✓ passed   ! warning: allowed, AI Support says why   ✗ error: AI Support must fix it',
    'Check 1: plugin types, parameter names and values. Check 2: the wires. Both only read the draft.',
    'Check 3: a copy of the draft runs in Studio for a few minutes, then your preset is put back.',
    'flowed: data passed along the wire.',
    'linked: called directly, not counted; no errors.',
    'waiting: sends only when something happens (an alert, a detection); it did not happen in the test.',
    'not exercised: needs a person (microphone, camera, typing).',
    'broken: something is wrong; AI Support should fix it.',
  ];

  // ---- service status ----------------------------------------------------------------------------
  function statusBanner(status) {
    if (!status || !status.phase) return {text: 'AI Support status is unknown.', level: 'error', busy: false};
    const model = status.model || 'the model';
    switch (status.phase) {
      case 'starting': return {text: 'Starting AI Support…', level: 'info', busy: true};
      case 'loading': {
        const s = Number(status.seconds);
        return {text: `Loading ${model}…` + (Number.isFinite(s) ? ` ${Math.round(s)} s` : ''), level: 'info', busy: true};
      }
      case 'ready': return {text: `Ready - ${model}`, level: 'ok', busy: false};
      case 'not_enough_memory':
        return {text: status.message || 'There is not enough free memory for AI Support.', level: 'error', busy: false};
      case 'failed':
        return {text: status.message || 'AI Support stopped with an error.', level: 'error', busy: false};
      case 'stopped':
        if (status.reason === 'idle')
          return {text: `${status.message || 'AI Support stopped after a while without use.'} Press Start to start it again.`,
                  level: 'info', busy: false};
        return {text: 'AI Support is not running. Press Start to load its model (about 2 minutes, roughly 40 GB of memory).',
                level: 'info', busy: false};
      default: return {text: `AI Support: ${status.phase}`, level: 'info', busy: false};
    }
  }

  // Before Studio loads a preset (2026-12-04): a second vLLM engine next to AI Support's can take minutes or
  // fail (backlog B.4). 'ask' when AI Support holds a model it is not using (or is loading one), 'notify'
  // when it is in use (answering, check 3, a confirmation waiting), 'none' when it holds nothing.
  function loadDecision(status, state) {
    const phase = status && status.phase;
    if (phase === 'starting' || phase === 'loading') return 'ask';
    if (phase !== 'ready') return 'none';
    return state && state.in_use ? 'notify' : 'ask';
  }

  function loadDialogTitle(status, state) {
    const phase = status && status.phase;
    if (phase === 'starting' || phase === 'loading') return 'AI Support is still loading its model';
    return state && !state.in_use ? 'AI Support is still running (idle)' : 'AI Support is still running';
  }

  function loadDialogText(state) {
    return 'It holds a copy of the model in GPU memory. Loading this preset next to it can take several minutes or fail.' +
           (state && state.unsaved ? ' The unsaved draft will be lost.' : '') +
           (state ? '' : ' If it is answering, closing it stops the answer.');   // its state could not be read
  }

  // What the page does with a /save answer: saved, ask to replace (exists), ask for another name (bad_name),
  // wait for the answer (busy) or show the error (review minor 7: "the draft is empty" kept asking for a name)
  function saveOutcome(status, data) {
    if (status >= 200 && status < 300) return 'saved';
    if (status === 409) return data && data.busy ? 'busy' : 'exists';
    if (status === 400 && /preset name/i.test(String((data && data.error) || ''))) return 'bad_name';
    return 'error';
  }

  // What opening the sidebar does (2026-12-04, user): never start AI Support - its model takes about 40 GB, so
  // it loads only when Start is pressed. 'resume' a running one, 'watch' one loading, else 'wait' for Start.
  function openAction(status) {
    const phase = status && status.phase;
    if (phase === 'ready') return 'resume';
    if (phase === 'starting' || phase === 'loading') return 'watch';
    return 'wait';
  }

  // The model menu next to Start (2026-12-16): the browser's last choice if it is still offered, else the model
  // the service last ran, else the first (the default)
  function modelChoice(models, stored, status) {
    const values = (models || []).map(m => m.value);
    if (!values.length) return null;
    if (stored && values.includes(stored)) return stored;
    if (status && values.includes(status.model)) return status.model;
    return values[0];
  }

  // The Start button: whenever nothing is starting or running, an unknown status included (review minor 8)
  function canStart(status) {
    return !status || !['starting', 'loading', 'ready'].includes(status.phase);
  }

  function presetNameError(name) {
    return PRESET_NAME_RE.test(String(name || '')) ? null
      : 'A preset name uses letters, digits and _ . + - (up to 80), starting with a letter or digit.';
  }

  const api = {escapeHtml, emptyChat, reduceChat, fromState, renderMessageHtml, draftGraph, paramsTitle,
               nodeStatus, checksRows, checksVerdict, CHECKS_HELP, statusBanner, presetNameError, saveOutcome, canStart, openAction, modelChoice,
               loadDecision, loadDialogTitle, loadDialogText};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AISupportLogic = api;
})(typeof window !== 'undefined' ? window : this);
