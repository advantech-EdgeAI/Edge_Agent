// Studio's AI Support sidebar and draft layer (AI Support phase 4,
// docs/superpowers/specs/2026-12-02-ai-support-assistant-design.md §5). The logic (chat reducer, draft graph,
// checks, escaping) is in ai_support_logic.js and tested with node; this file only touches the DOM.
// The page talks to Studio's /api/ai_support/* routes (nano_llm/web/ai_support_relay.py), never to the service.
// Nothing polls while the sidebar is closed (any request keeps the service from idling out).
(function () {
  'use strict';
  const L = window.AISupportLogic;
  const API = '/api/ai_support';
  const STORE_KEY = 'edgeAgent.aiSupportOpen';
  const MODEL_KEY = 'edgeAgent.aiSupportModel';
  const CHECKS_KEY = 'edgeAgent.aiSupportChecksOpen';
  const START_GRACE_MS = 30000;        // the supervisor picks the start request up within a few seconds
  const DRAFT_HINT = 'Draft: no plugin has been created and the running preset is not affected.';

  const S = {
    open: false, status: null, totalGb: null, startRequestedAt: 0,
    chat: L.emptyChat(), since: 0, pollSeq: 0, statusTimer: null,
    draft: null, io: {}, checks: null, live: null, unsaved: false, savedName: null, lastName: null,
    showDraft: false, draftEditor: null, draftCanvas: null, rendered: [], liveProgress: null, checksOpen: true,
  };

  // ---- helpers -----------------------------------------------------------------------------------
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function store(open) {
    try { localStorage.setItem(STORE_KEY, open ? '1' : '0'); } catch (e) { /* private window */ }
  }
  function stored() {
    try { return localStorage.getItem(STORE_KEY) === '1'; } catch (e) { return false; }
  }

  async function api(method, path, body) {
    const init = {method, credentials: 'same-origin', headers: {Accept: 'application/json'}};
    if (method === 'POST') {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body || {});
    }
    try {
      const r = await fetch(API + path, init);
      let data = {};
      try { data = await r.json(); } catch (e) { /* not JSON */ }
      return {status: r.status, ok: r.ok, data};
    } catch (e) {
      return {status: 0, ok: false, data: {error: 'Studio did not answer.'}};
    }
  }

  function notice(text, level) {
    const el = $('aiSupportNotice');
    el.textContent = text || '';
    el.className = 'ai-notice' + (level ? ` ai-${level}` : '');
  }

  // ---- DOM ---------------------------------------------------------------------------------------
  function build() {
    const nav = $('navbarAgent') && $('navbarAgent').closest('li');
    if (nav) {
      const li = document.createElement('li');
      li.className = 'nav-item';
      li.innerHTML = '<a class="nav-link" id="navbarAISupport" href="#">AI Support</a>';
      nav.parentNode.insertBefore(li, nav);
      li.firstChild.addEventListener('click', e => { e.preventDefault(); showPanel(); });
    }
    document.body.insertAdjacentHTML('beforeend', `
      <div class="offcanvas offcanvas-end ai-support-panel" tabindex="-1" id="aiSupportPanel"
           data-bs-scroll="true" data-bs-backdrop="false" aria-labelledby="aiSupportTitle">
        <div class="offcanvas-header py-2">
          <h6 class="offcanvas-title" id="aiSupportTitle">AI Support</h6>
          <button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Hide"></button>
        </div>
        <div class="offcanvas-body d-flex flex-column pt-0">
          <div id="aiSupportBanner" class="ai-banner"><span class="ai-banner-text"></span>
            <select id="aiSupportModel" class="form-select form-select-sm ms-2 ai-model-select" style="display: none"
                    title="The model AI Support loads when you press Start"></select>
            <button type="button" class="btn btn-sm btn-outline-light ms-2" id="aiSupportRetry" style="display: none">Start</button></div>
          <div id="aiSupportChat" class="ai-chat flex-grow-1"></div>
          <form id="aiSupportForm" class="ai-input d-flex gap-2 mt-2">
            <textarea id="aiSupportInput" class="form-control form-control-sm" rows="2"
                      placeholder="Describe what the system should do…"></textarea>
            <button type="submit" class="btn btn-sm btn-primary" id="aiSupportSend">Send</button>
          </form>
          <div class="ai-checks-box mt-2">
            <div class="ai-checks-head d-flex align-items-center">
              <button type="button" class="ai-checks-toggle flex-grow-1" id="aiSupportChecksToggle" aria-expanded="true">
                <span class="ai-caret">▾</span> Checks: <span id="aiSupportVerdict"></span></button>
              <button type="button" class="ai-help-btn" id="aiSupportChecksHelpBtn" title="What the checks mean">?</button>
            </div>
            <div id="aiSupportChecksHelp" class="ai-checks-help" style="display: none"></div>
            <div id="aiSupportChecks" class="ai-checks"></div>
          </div>
          <div class="d-flex gap-2 mt-2 flex-wrap">
            <button type="button" class="btn btn-sm btn-success" id="aiSupportRun">Run it</button>
            <button type="button" class="btn btn-sm btn-outline-light" id="aiSupportSave">Save as preset</button>
            <button type="button" class="btn btn-sm btn-outline-warning" id="aiSupportDiscard">Discard draft</button>
          </div>
          <div id="aiSupportNotice" class="ai-notice"></div>
          <button type="button" class="btn btn-sm btn-outline-danger mt-2" id="aiSupportClose">Close AI Support</button>
        </div>
      </div>
      <div class="modal fade" id="aiSupportConfirm" tabindex="-1" data-bs-backdrop="static" data-bs-keyboard="false">
        <div class="modal-dialog"><div class="modal-content">
          <div class="modal-header"><h5 class="modal-title">AI Support asks to test the draft</h5></div>
          <div class="modal-body"><p id="aiSupportConfirmText"></p></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="aiSupportDecline">Decline</button>
            <button type="button" class="btn btn-primary" id="aiSupportAllow">Allow</button>
          </div>
        </div></div>
      </div>
      <div class="modal fade" id="aiSupportRunDialog" tabindex="-1">
        <div class="modal-dialog"><div class="modal-content">
          <div class="modal-header"><h5 class="modal-title">Run the draft</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cancel"></button></div>
          <div class="modal-body">
            <p id="aiSupportRunText"></p>
            <div class="form-check"><input class="form-check-input" type="checkbox" id="aiSupportRunClose">
              <label class="form-check-label" for="aiSupportRunClose">Also close AI Support to free memory</label></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-primary" id="aiSupportRunGo">Load</button>
          </div>
        </div></div>
      </div>
      <div class="modal fade" id="aiSupportLoadDialog" tabindex="-1">
        <div class="modal-dialog"><div class="modal-content">
          <div class="modal-header"><h5 class="modal-title" id="aiSupportLoadTitle">AI Support is still running (idle)</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cancel"></button></div>
          <div class="modal-body"><p id="aiSupportLoadText"></p></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
            <button type="button" class="btn btn-outline-warning" id="aiSupportLoadAnyway">Load anyway</button>
            <button type="button" class="btn btn-primary" id="aiSupportLoadClose">Close AI Support and load</button>
          </div>
        </div></div>
      </div>`);

    const panel = $('aiSupportPanel');
    panel.addEventListener('shown.bs.offcanvas', onOpened);
    panel.addEventListener('hidden.bs.offcanvas', onHidden);
    $('aiSupportForm').addEventListener('submit', e => { e.preventDefault(); send(); });
    $('aiSupportInput').addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    });
    $('aiSupportRetry').addEventListener('click', () => start());
    $('aiSupportModel').addEventListener('change', e => {
      try { localStorage.setItem(MODEL_KEY, e.target.value); } catch (err) { /* private window */ }
    });
    $('aiSupportAllow').addEventListener('click', () => answerConfirm(true));
    $('aiSupportDecline').addEventListener('click', () => answerConfirm(false));
    $('aiSupportSave').addEventListener('click', () => saveFlow());
    $('aiSupportRun').addEventListener('click', () => runIt());
    $('aiSupportRunGo').addEventListener('click', () => runGo());
    $('aiSupportDiscard').addEventListener('click', () => discard());
    $('aiSupportClose').addEventListener('click', () => closeService());
    $('aiSupportChecksHelp').innerHTML = L.CHECKS_HELP.map(line => `<div>${L.escapeHtml(line)}</div>`).join('');
    $('aiSupportChecksHelpBtn').addEventListener('click', () => {
      const help = $('aiSupportChecksHelp');
      help.style.display = help.style.display === 'none' ? '' : 'none';
    });
    $('aiSupportChecksToggle').addEventListener('click', () => setChecksOpen(!S.checksOpen));
    try { S.checksOpen = localStorage.getItem(CHECKS_KEY) !== '0'; } catch (e) { S.checksOpen = true; }
    setChecksOpen(S.checksOpen);
  }

  function showPanel() {
    bootstrap.Offcanvas.getOrCreateInstance($('aiSupportPanel')).show();
  }

  // ---- service status ----------------------------------------------------------------------------
  function effectivePhase(status) {
    // a start was asked for, but the status file still shows the previous run: it is starting
    const at = (status && status.at ? status.at * 1000 : 0);
    if (S.startRequestedAt && at < S.startRequestedAt && Date.now() - S.startRequestedAt < START_GRACE_MS &&
        status && status.phase !== 'ready' && status.phase !== 'loading')
      return Object.assign({}, status, {phase: 'starting'});
    return status;
  }

  function showStatus() {
    const shown = effectivePhase(S.status);
    const b = L.statusBanner(shown);
    const banner = $('aiSupportBanner');
    banner.className = `ai-banner ai-${b.level}` + (b.busy ? ' ai-busy' : '');
    banner.querySelector('.ai-banner-text').textContent = b.text;
    const phase = shown && shown.phase;
    $('aiSupportRetry').style.display = L.canStart(shown) ? '' : 'none';   // an unknown status too (minor 8)
    showModelMenu(L.canStart(shown));
    $('aiSupportTitle').textContent = 'AI Support' + (S.status && S.status.model ? ` - ${S.status.model}` : '');
    updateControls();
  }

  // The model menu next to Start (2026-12-16): offered by /status, remembered per browser
  function showModelMenu(visible) {
    const menu = $('aiSupportModel');
    const models = (S.status && S.status.models) || [];
    if (!models.length) { menu.style.display = 'none'; return; }
    let stored = null;
    try { stored = localStorage.getItem(MODEL_KEY); } catch (e) { /* private window */ }
    const choice = menu.value || L.modelChoice(models, stored, S.status);
    if (menu.options.length !== models.length) {
      menu.textContent = '';
      for (const m of models) menu.add(new Option(m.label, m.value));
    }
    menu.value = models.some(m => m.value === choice) ? choice : models[0].value;
    menu.style.display = visible ? '' : 'none';
  }

  async function refreshStatus() {
    const r = await api('GET', '/status');
    S.status = r.ok ? r.data : null;
    if (r.ok && r.data.total_gb !== undefined) S.totalGb = r.data.total_gb;
    showStatus();
    return effectivePhase(S.status);
  }

  function stopStatusTimer() {
    if (S.statusTimer) clearTimeout(S.statusTimer);
    S.statusTimer = null;
  }

  async function watchStatus() {
    stopStatusTimer();
    if (!S.open) return;
    const status = await refreshStatus();
    if (!S.open) return;
    const phase = status && status.phase;
    if (phase === 'ready') { resume(); return; }
    if (phase === 'starting' || phase === 'loading') S.statusTimer = setTimeout(watchStatus, 3000);
  }

  async function start() {
    S.startRequestedAt = Date.now();
    showStatus();
    const model = $('aiSupportModel').value || undefined;
    const r = await api('POST', '/start', model ? {model} : {});
    if (!r.ok) notice(r.data.error || `Could not start AI Support (${r.status}).`, 'error');
    watchStatus();
  }

  async function onOpened() {
    S.open = true;
    store(true);
    updateDraftToggle();
    const status = await refreshStatus();
    const action = L.openAction(status);              // never starts it: the model loads when Start is pressed
    if (action === 'resume') resume();
    else if (action === 'watch') watchStatus();
  }

  function onHidden() {
    S.open = false;
    store(false);
    S.pollSeq++;                                        // ends the long poll after its current request
    stopStatusTimer();
    updateDraftToggle();
  }

  // ---- conversation ------------------------------------------------------------------------------
  async function resume() {
    const r = await api('GET', '/state');
    if (!r.ok) {
      // the status can still say "ready" while the service shuts down (HTTP first, then the model): wait, or
      // status -> resume -> status would loop without pause (final review 2026-12-03, 1833 requests in 5 s)
      if (r.status !== 503) notice(r.data.error || `AI Support answered ${r.status}.`, 'error');
      await sleep(3000);
      if (S.open) watchStatus();
      return;
    }
    applyState(r.data);
    pollLoop();
  }

  function applyState(state) {
    S.chat = L.fromState(state);
    S.since = S.chat.since;
    S.draft = state.draft || null;
    S.io = state.draft_io || {};
    S.checks = state.checks || null;
    S.unsaved = !!state.unsaved;
    S.live = state.live || null;                     // the last check 3 of this draft
    S.liveProgress = state.live_progress || null;    // a check 3 still running (the page reloaded meanwhile)
    renderAll();
  }

  async function pollLoop() {
    const mine = ++S.pollSeq;
    while (S.open && mine === S.pollSeq) {
      const r = await api('GET', `/events?since=${S.since}&wait=20`);
      if (!S.open || mine !== S.pollSeq) return;
      if (r.status === 503) { watchStatus(); return; }          // the service stopped (idle, closed, crashed)
      if (!r.ok) { await sleep(3000); continue; }
      if (r.data.next < S.since) { resume(); return; }          // a new service process numbers from 0 again
      if (r.data.missed) { resume(); return; }                  // events left the ring before this page read them
      S.since = r.data.next;
      for (const ev of r.data.events || []) handle(ev);
      renderAll();
    }
  }

  function handle(ev) {
    switch (ev.event) {
      case 'draft':
        S.draft = ev.preset || null;
        S.io = ev.io || {};
        S.unsaved = !!ev.preset;
        S.live = null;                                  // a changed draft has not been run
        S.savedName = null;
        break;
      case 'checks':
        S.checks = ev;
        break;
      case 'live_check':
        S.live = ev;
        break;
      case 'live_progress':
        S.liveProgress = ev.text || null;
        break;
      case 'reset':
        S.liveProgress = null;
        S.draft = null; S.io = {}; S.checks = null; S.live = null; S.unsaved = false; S.savedName = null; S.lastName = null;
        break;
    }
    S.chat = L.reduceChat(S.chat, ev);
  }

  async function send() {
    const input = $('aiSupportInput');
    const text = input.value.trim();
    if (!text || S.chat.busy) return;
    input.value = '';
    S.chat = L.reduceChat(S.chat, {event: 'user', text});
    renderAll();
    const r = await api('POST', '/turn', {text});
    if (!r.ok) {
      S.chat = Object.assign(L.reduceChat(S.chat, {event: 'alert', message: r.data.error || `Error ${r.status}`}),
                             {busy: false});
      renderAll();
    }
  }

  async function answerConfirm(allow) {
    const pending = S.chat.pendingConfirm;
    bootstrap.Modal.getOrCreateInstance($('aiSupportConfirm')).hide();
    if (!pending) return;
    S.chat = L.reduceChat(S.chat, {event: 'confirm_answered', id: pending.id});
    const r = await api('POST', '/confirm', {id: pending.id, allow});
    if (!r.ok) notice(r.data.error || 'The question was no longer waiting.', 'warning');
    renderAll();
  }

  // ---- rendering ---------------------------------------------------------------------------------
  function renderChat() {
    const box = $('aiSupportChat');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    const messages = S.chat.messages;
    // only messages whose object changed are redrawn (the reducer keeps unchanged ones as the same objects)
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i], have = S.rendered[i];
      if (have && have.msg === m) continue;
      const el = have ? have.el : document.createElement('div');
      el.className = `ai-msg ai-msg-${m.role}` + (m.status ? ` ai-tool-${m.status}` : '') + (m.done ? '' : ' ai-streaming');
      el.innerHTML = L.renderMessageHtml(m);
      if (!have) box.appendChild(el);
      S.rendered[i] = {msg: m, el};
    }
    while (S.rendered.length > messages.length) S.rendered.pop().el.remove();
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  function setChecksOpen(open) {
    S.checksOpen = open;
    try { localStorage.setItem(CHECKS_KEY, open ? '1' : '0'); } catch (e) { /* private window */ }
    $('aiSupportChecks').style.display = open ? '' : 'none';
    $('aiSupportChecksToggle').setAttribute('aria-expanded', String(open));
    $('aiSupportChecksToggle').querySelector('.ai-caret').textContent = open ? '▾' : '▸';
  }

  function renderChecks() {
    const verdict = L.checksVerdict(S.checks, S.live, S.liveProgress);
    const v = $('aiSupportVerdict');
    v.textContent = verdict.text;
    v.className = `ai-verdict ai-${verdict.level}`;
    const box = $('aiSupportChecks');
    box.innerHTML = L.checksRows(S.checks, S.live, S.liveProgress).map(row =>
      `<div class="ai-check ai-${row.level}${row.sub ? ' ai-check-sub' : ''}">${L.escapeHtml(row.text)}</div>`).join('');
  }

  function updateControls() {
    const ready = effectivePhase(S.status) && effectivePhase(S.status).phase === 'ready';
    const busy = S.chat.busy;
    $('aiSupportInput').disabled = !ready || busy;
    $('aiSupportSend').disabled = !ready || busy;
    $('aiSupportSend').textContent = busy ? 'Answering…' : 'Send';
    for (const id of ['aiSupportRun', 'aiSupportSave']) $(id).disabled = !ready || busy || !S.draft;
    $('aiSupportDiscard').disabled = !ready || busy || !S.draft;
  }

  function renderAll() {
    renderChat();
    renderChecks();
    updateControls();
    const pending = S.chat.pendingConfirm, modal = $('aiSupportConfirm');
    if (pending && !modal.classList.contains('show')) {
      $('aiSupportConfirmText').textContent = pending.summary;
      bootstrap.Modal.getOrCreateInstance(modal).show();
    } else if (!pending && modal.classList.contains('show')) {
      bootstrap.Modal.getOrCreateInstance(modal).hide();
    }
    updateDraftToggle();
    drawDraft();
  }

  // ---- draft layer -------------------------------------------------------------------------------
  function updateDraftToggle() {
    const hook = $('ai_support_draft_toggle');
    if (!hook) return;
    const visible = S.open || !!S.draft;
    if (!visible && S.showDraft) setShowDraft(false);
    if (!visible) { hook.innerHTML = ''; return; }
    if (!hook.querySelector('.ai-draft-toggle')) {
      hook.innerHTML = `<span class="btn-group btn-group-sm ai-draft-toggle" role="group">
          <button type="button" class="btn btn-outline-secondary" data-layer="running">Running</button>
          <button type="button" class="btn btn-outline-secondary" data-layer="draft">Draft (AI Support)</button></span>`;
      hook.addEventListener('click', e => {
        const b = e.target.closest('[data-layer]');
        if (b) setShowDraft(b.dataset.layer === 'draft');
      });
    }
    for (const b of hook.querySelectorAll('[data-layer]'))
      b.classList.toggle('active', (b.dataset.layer === 'draft') === S.showDraft);
  }

  function setShowDraft(show) {
    const running = $('drawflow'), layer = $('drawflow_draft');
    if (!running || !layer) return;
    S.showDraft = show;
    S.drawn = null;                                    // shown again: size and fit may have changed
    running.style.display = show ? 'none' : '';
    layer.style.display = show ? 'flex' : 'none';
    updateDraftToggle();
    drawDraft();
  }

  function ensureDraftEditor() {
    const layer = $('drawflow_draft');
    if (!layer) return null;
    if (S.draftEditor && S.draftCanvas && layer.contains(S.draftCanvas)) return S.draftEditor;
    layer.classList.add('ai-draft-layer');
    layer.innerHTML = `<div class="ai-draft-hint">${L.escapeHtml(DRAFT_HINT)}</div><div class="ai-draft-canvas"></div>`;
    S.draftCanvas = layer.querySelector('.ai-draft-canvas');
    // the node editor's own handlers stop the grid from moving while the pointer is inside
    layer.addEventListener('mouseenter', () => { if (typeof grid !== 'undefined' && grid) grid.disable(); });
    layer.addEventListener('mouseleave', () => { if (typeof grid !== 'undefined' && grid) grid.enable(); });
    const editor = new Drawflow(S.draftCanvas);
    editor.editor_mode = 'fixed';                       // read only, as the kiosk's pipeline (kiosk.js)
    editor.start();
    S.draftEditor = editor;
    return editor;
  }

  function drawDraft() {
    if (!S.showDraft) return;
    const fresh = !(S.draftEditor && S.draftCanvas && document.body.contains(S.draftCanvas));
    const editor = ensureDraftEditor();
    if (!editor) return;
    // redraw only when what it shows changed: a streamed answer polls several times a second (minor 3)
    const inputs = [S.draft, S.io, S.checks, S.live];
    if (!fresh && S.drawn && S.drawn.every((v, i) => v === inputs[i])) return;
    S.drawn = inputs;
    editor.clear();
    const graph = L.draftGraph(S.draft, S.io);
    const status = L.nodeStatus(S.checks, S.live, graph.nodes.map(n => n.name));
    const ids = {};
    for (const n of graph.nodes) {
      const html = `<div class="ai-draft-node-body" title="${L.paramsTitle(n)}">` +
                   `<div class="ai-draft-name">${L.escapeHtml(n.name)}</div>` +
                   `<div class="ai-draft-type">${L.escapeHtml(n.type)}</div></div>`;
      ids[n.name] = editor.addNode(n.name, n.inputs, n.outputs, n.x, n.y,
                                   `ai-draft-node draft-${status[n.name] || 'ok'}`, {}, html);
    }
    for (const w of graph.wires) {
      if (ids[w.from] === undefined || ids[w.to] === undefined) continue;
      try { editor.addConnection(ids[w.from], ids[w.to], `output_${w.output + 1}`, `input_${w.input + 1}`); }
      catch (e) { /* a port the counts did not cover */ }
    }
    fitDraft(editor);
  }

  // read only means no dragging: scale the whole draft into the visible area (never above 1)
  function fitDraft(editor) {
    const box = S.draftCanvas.getBoundingClientRect();
    const nodes = [...S.draftCanvas.querySelectorAll('.drawflow-node')];
    if (!nodes.length || !box.width || !box.height) return;
    let right = 0, bottom = 0;
    for (const n of nodes) {
      right = Math.max(right, n.offsetLeft + n.offsetWidth);
      bottom = Math.max(bottom, n.offsetTop + n.offsetHeight);
    }
    const zoom = Math.max(0.2, Math.min(1, (box.width - 20) / (right + 20), (box.height - 20) / (bottom + 20)));
    editor.zoom = zoom;
    editor.canvas_x = 0;
    editor.canvas_y = 0;
    editor.precanvas.style.transformOrigin = '0 0';
    editor.precanvas.style.transform = `translate(0px, 0px) scale(${zoom})`;
  }

  // ---- save / run / discard / close --------------------------------------------------------------
  async function saveFlow() {
    let name = window.prompt('Preset name', S.lastName || 'AI_Draft');   // the last name: replace or rename
    while (name !== null) {
      const problem = L.presetNameError(name);
      if (problem) { name = window.prompt(`${problem}\nPreset name`, name); continue; }
      let r = await api('POST', '/save', {name});
      let outcome = L.saveOutcome(r.status, r.data);
      // the same name again: offer to replace it (adding to a preset just made, user request 2026-12-03)
      if (outcome === 'exists' && window.confirm(`${name}.json already exists. Replace it with the draft?`)) {
        r = await api('POST', '/save', {name, overwrite: true});
        outcome = L.saveOutcome(r.status, r.data);
      }
      if (outcome === 'saved') {
        S.savedName = S.lastName = name;
        S.unsaved = false;
        notice(`Saved ${r.data.path}`, 'ok');
        return name;
      }
      if (outcome === 'exists' || outcome === 'bad_name') {
        name = window.prompt(`${r.data.error || 'Choose another name.'}\nPreset name`, name);
        continue;
      }
      // busy, an empty draft, a stopped service: asking for another name would not help (minor 7)
      notice(r.data.error || `Error ${r.status}`, outcome === 'busy' ? 'warning' : 'error');
      return null;
    }
    return null;
  }

  async function runIt() {
    if (!S.draft) return;
    const name = (!S.savedName || S.unsaved) ? await saveFlow() : S.savedName;
    if (!name) return;
    S.runName = name;
    $('aiSupportRunText').textContent = `Load ${name} now? The running preset is replaced.`;
    $('aiSupportRunClose').checked = S.totalGb !== null && S.totalGb < 100;
    bootstrap.Modal.getOrCreateInstance($('aiSupportRunDialog')).show();
  }

  async function runGo() {
    bootstrap.Modal.getOrCreateInstance($('aiSupportRunDialog')).hide();
    if ($('aiSupportRunClose').checked && !(await closeAndWait())) {
      notice('A test is running in Studio; load the preset after it has finished.', 'warning');
      return;
    }
    loadPresetNow(S.runName);                           // studio.js: restart_and_load, without asking again
  }

  // ---- before Studio loads a preset (studio.js loadPreset, 2026-12-04) ----------------------------
  // A second vLLM engine next to AI Support's can take minutes or fail (backlog B.4): ask whether to close
  // an AI Support that holds the model without using it. Resolves true to load, false to stay.
  const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => null)]);
  const CLOSE_WAIT_MS = 30000;          // how long Studio waits for AI Support to give its memory back

  function studioAlert(level, message) {
    if (typeof addAlert === 'function')
      addAlert({id: `ai-support-load-${Date.now()}`, category: 'ai_support_load', level: level, timeout: 15000,
                time: new Date().toLocaleTimeString(), message: message});
  }

  // Stop AI Support and wait (by the clock, status requests included) until it no longer holds the model.
  // false when it refused (a check 3 is running in Studio).
  async function closeAndWait() {
    studioAlert('info', 'Closing AI Support to free GPU memory...');
    const r = await within(api('POST', '/stop', {}), 12000);
    if (r && r.status === 409) return false;
    store(false);
    const started = Date.now();
    while (Date.now() - started < CLOSE_WAIT_MS) {
      const s = await within(api('GET', '/status'), 2000);
      if (s && s.ok && !['starting', 'loading', 'ready'].includes(s.data.phase)) break;
      await sleep(1000);
    }
    return true;
  }

  function chooseOnLoad() {
    return new Promise(resolve => {
      const dialog = $('aiSupportLoadDialog');
      const modal = bootstrap.Modal.getOrCreateInstance(dialog);
      let answer = 'cancel';
      const pick = value => () => { answer = value; modal.hide(); };
      const close = pick('close'), anyway = pick('anyway');
      $('aiSupportLoadClose').addEventListener('click', close);
      $('aiSupportLoadAnyway').addEventListener('click', anyway);
      dialog.addEventListener('hidden.bs.modal', function done() {
        dialog.removeEventListener('hidden.bs.modal', done);
        $('aiSupportLoadClose').removeEventListener('click', close);
        $('aiSupportLoadAnyway').removeEventListener('click', anyway);
        resolve(answer);
      });
      modal.show();
    });
  }

  async function beforeLoad(name) {
    if (!$('aiSupportLoadDialog')) return true;          // pages without AI Support
    const st = await within(api('GET', '/status'), 2000);
    const status = st && st.ok ? st.data : null;
    let state = null;
    if (status && status.phase === 'ready') {
      const r = await within(api('GET', '/state'), 2000);
      state = r && r.ok ? r.data : null;
    }
    const decision = L.loadDecision(status, state);
    if (decision === 'none') return true;
    // in use: load, and say why it may be slow on the reload overlay (an alert was replaced by it at once)
    if (decision === 'notify')
      return {note: 'AI Support is also using GPU memory; loading this preset may take several minutes.'};
    $('aiSupportLoadTitle').textContent = L.loadDialogTitle(status, state);
    $('aiSupportLoadText').textContent = L.loadDialogText(state);
    const answer = await chooseOnLoad();
    if (answer === 'cancel') return false;
    if (answer === 'close' && !(await closeAndWait())) {
      studioAlert('warning', 'AI Support is running a test in Studio; load the preset after it has finished.');
      return false;
    }
    return true;
  }

  async function discard() {
    if (!window.confirm('Discard the draft? The conversation stays.')) return;
    const r = await api('POST', '/draft/clear', {});
    if (!r.ok) notice(r.data.error || `Error ${r.status}`, 'warning');
  }

  async function closeService() {
    if (S.unsaved && S.draft && !window.confirm('The draft is not saved. Close AI Support anyway?')) return;
    const r = await api('POST', '/stop', {});
    if (r.status === 409) { notice('A test is running in Studio; close AI Support after it has finished.', 'warning'); return; }
    if (!r.ok) {                                       // it may still be running: keep everything (minor 6)
      notice(r.data.error || `Could not stop AI Support (${r.status || 'no answer'}); try again.`, 'error');
      return;
    }
    S.startRequestedAt = 0;
    S.chat = L.emptyChat(); S.rendered.forEach(x => x.el.remove()); S.rendered = [];
    S.draft = null; S.io = {}; S.checks = null; S.live = null; S.unsaved = false; S.savedName = null; S.lastName = null;
    notice('');
    bootstrap.Offcanvas.getOrCreateInstance($('aiSupportPanel')).hide();
    renderAll();
  }

  // ---- start -------------------------------------------------------------------------------------
  async function init() {
    if (typeof viewMode !== 'undefined' && viewMode) return;   // the sensor and pipeline pages have no AI Support
    build();
    if (!stored()) return;                              // reopen after a reload (Run it, check 3 restart Studio)
    const r = await api('GET', '/status');
    if (r.ok && ['starting', 'loading', 'ready'].includes(r.data.phase)) showPanel();
    else store(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  window.AISupport = {state: S, show: showPanel, beforeLoad: beforeLoad};
})();
