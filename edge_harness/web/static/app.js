/* edge_harness web UI: the DOM and the network. The state and the Markdown are in logic.js. No inline script or
   style anywhere (the page's CSP forbids both): styles are classes, handlers are addEventListener. */
(function () {
  "use strict";
  const L = window.EdgeHarnessLogic;
  const $ = (id) => document.getElementById(id);
  const RETRY_MS = 3000;
  const STATUS_TEXT = { running: "running", confirming: "waiting for you", done: "", error: "failed", denied: "denied", timeout: "timed out" };
  const MODE_TEXT = { default: "Asks before changes", accept_edits: "Edits files without asking", read_only: "Read only", full: "Never asks" };
  const STOP_GUARD_MS = 700;          // Send turns into Stop under the pointer: a double click must not stop the answer

  let state = L.initialState();
  let source = null;
  let renderQueued = false;
  let confirmBusy = false;
  let selected = null;                // {turn: index in turns(), id}: the step whose output is on the right
  let hideRestored = false;
  let question = null;                // a choice this page is asking: {title, text, options: [[label, action, primary]]}
  let busySince = 0;
  let sending = false;
  let sid = "";                       // the conversation on the screen ("" when the server has only one)
  let hub = { multi: false };         // GET /api/sessions
  const unread = new Set();           // conversations that finished while another was on the screen
  const drafts = new Map();           // session id -> unsent text
  const attached = new Map();         // session id -> files of the next message: {name, size, path, done, error, request, thumb}
  let device = null;                  // the last L.deviceView()
  const turnViews = new WeakMap();    // turn object -> its DOM
  const localAlerts = [];
  let deviceTimer = null;
  const guard = L.accessGuard(() => {      // a 401 anywhere: stop everything that polls and ask for the code
    clearInterval(deviceTimer);
    if (source) { source.close(); source = null; }
    showLogin();
  });

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  const SVG = "http://www.w3.org/2000/svg";
  function icon(name) {
    const svg = document.createElementNS(SVG, "svg"), use = document.createElementNS(SVG, "use");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }
  function iconButton(name, label, cls) {       // an icon always has its words for the pointer and for screen readers
    const b = h("button", "icon-btn" + (cls ? " " + cls : ""));
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(name));
    return b;
  }

  // ---------------------------------------------------------------- network
  // Calls about the conversation on the screen carry its id; the list and the folders do not.
  function url(path) { return sid && !/^\/api\/(sessions|folders|login)/.test(path) ? path + "?s=" + encodeURIComponent(sid) : path; }

  async function post(path, body) {
    try {
      const res = await fetch(url(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
      if (path !== "/api/login") guard.check(res.status);
      let json = null;
      try { json = await res.json(); } catch (e) { /* 204 or no body */ }
      return { ok: res.ok, status: res.status, json: json };
    } catch (e) {
      return { ok: false, status: 0, json: { error: "cannot reach the server" } };
    }
  }

  function notify(message) {
    const entry = { message: message };
    localAlerts.push(entry);
    schedule();
    setTimeout(() => { localAlerts.splice(localAlerts.indexOf(entry), 1); schedule(); }, 7000);
  }

  function setConnected(on) {
    $("conn-text").textContent = on ? "" : "Reconnecting\u2026";
    $("conn").title = on ? "Connected to the harness on this device" : "The harness on this device does not answer";
    $("conn").setAttribute("aria-label", on ? "Connected" : "Reconnecting");
    $("conn").classList.toggle("off", !on);
  }

  async function checkAccess() {
    try {
      const res = await fetch("/api/sessions");
      if (guard.check(res.status)) return false;
    } catch (e) { /* offline: connect() keeps retrying */ }
    return true;
  }

  function connect() {
    if (source) source.close();
    const mine = source = new EventSource(url("/api/events"));
    source.addEventListener("snapshot", (e) => {
      if (source !== mine) return;
      state = L.reduce(state, Object.assign({ event: "snapshot" }, JSON.parse(e.data)));
      setConnected(true);
      fullRender();
    });
    source.onmessage = (e) => {
      if (source !== mine) return;
      const ev = JSON.parse(e.data);
      if (ev.event === "sessions") return loadSessions();
      if (ev.event === "gone") return newSession();
      if (ev.event === "reload") return connect();       // another model or a resumed conversation: a new snapshot
      state = L.reduce(state, ev);
      schedule();
      if (ev.event === "turn_done" || ev.event === "reset") pollDevice();      // the session counts changed
    };
    source.onerror = async () => {
      mine.close();
      if (source !== mine) return;
      source = null;
      setConnected(false);
      if (guard.lost || !(await checkAccess())) return showLogin();
      setTimeout(async () => {
        if (source) return;                         // another conversation was opened meanwhile
        if (!(await loadSessions()) || !hub.multi || (await sessionExists())) connect();
        else newSession();                          // deleted, or an unused one the restarted server does not know
      }, RETRY_MS);
    };
  }

  function showLogin() {
    $("login").hidden = false;
    $("login-token").focus();
  }

  // ---------------------------------------------------------------- the list of conversations
  async function loadSessions() {
    try {
      const res = await fetch("/api/sessions");
      if (guard.check(res.status) || !res.ok) return false;
      const next = await res.json();
      L.noteFinished(hub.sessions, next.sessions, sid, unread);
      hub = next;
      renderSessions();
      return true;
    } catch (e) { return false; }
  }

  async function sessionExists() {
    try { return (await fetch(url("/api/status"))).status !== 404; } catch (e) { return true; }
  }

  function openSession(id) {
    if (id === sid && source) { closeOnNarrow(); return; }
    if (sid) drafts.set(sid, $("input").value);
    sid = id;
    unread.delete(id);
    try { history.replaceState(null, "", "#" + id); } catch (e) { /* only the address */ }
    $("input").value = drafts.get(id) || "";
    autosize();
    state = L.initialState();
    selected = question = null;
    hideRestored = false;
    draw();
    renderSessions();
    connect();
    closeOnNarrow();
    $("input").focus();
  }

  // A new conversation: in `root` (default: the folder in use), with the model in use unless told otherwise.
  async function newSession(root, model) {
    const body = {};
    const folder = root || (state.session || {}).root;
    const name = model || ((state.status || {}).model || {}).profile;
    if (folder) body.root = folder;
    if (name) body.model = name;
    let res = await post("/api/sessions/new", body);
    if (!res.ok && !root && res.status !== 0) res = await post("/api/sessions/new", {});       // that folder is gone
    if (res.ok) { if (res.json.id === sid) { connect(); closeOnNarrow(); $("input").focus(); } else openSession(res.json.id); loadSessions(); }
    return res;
  }

  function narrow() { return window.matchMedia("(max-width: 860px)").matches; }
  function closeOnNarrow() { if (narrow()) showSessions(false); }
  function showSessions(on) {
    $("sessions").hidden = !(on && hub.multi);
    $("clear-btn").hidden = hub.multi && !$("sessions").hidden;
  }
  function toggleSessions() {
    const on = $("sessions").hidden;
    showSessions(on);
    if (!narrow()) try { localStorage.setItem("eh-sessions", on ? "1" : "0"); } catch (e) { /* not remembered */ }
  }

  let renaming = null;
  function renderSessions() {
    if (renaming) return;                  // do not take the input away while a name is typed
    const box = $("session-list");
    const sessions = hub.sessions || [];
    const key = JSON.stringify([sessions, sid, Array.from(unread), new Date().getDate()]);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    box.textContent = "";
    L.sessionGroups(sessions, Date.now()).forEach((g) => {
      box.append(h("h2", null, g.name));
      g.sessions.forEach((s) => {
        const kind = L.sessionState(s, unread);
        const row = h("div", "session " + kind + (s.id === sid ? " current" : ""));
        const open = h("button", "session-open"), more = iconButton("more", "Rename or delete", "session-more");
        open.type = "button";
        open.dataset.focus = "open-" + s.id;
        more.dataset.focus = "more-" + s.id;
        if (s.id === sid) open.setAttribute("aria-current", "true");
        more.setAttribute("aria-label", "Rename or delete " + s.title);
        open.title = s.title + "\n" + s.root;
        const note = { waiting: "Waiting for you", busy: "Answering", unread: "Answered" }[kind];
        open.append(h("span", "name", s.title), h("span", "where", (note ? note + ", " : "") + L.baseName(s.root)));
        open.addEventListener("click", () => openSession(s.id));
        const items = [["edit", "Rename", () => renameSession(row, s)], ["trash", "Delete", () => deleteSession(s), true]];
        more.addEventListener("click", () => { const r = more.getBoundingClientRect(); showMenu(r.left, r.bottom, items, more); });
        row.addEventListener("contextmenu", (e) => { e.preventDefault(); showMenu(e.clientX, e.clientY, items, open); });
        row.append(open, more);
        box.append(row);
      });
    });
    if (focused) { const el = box.querySelector('[data-focus="' + focused + '"]'); if (el) el.focus({ preventScroll: true }); }
  }

  // An input in place of a row: Enter or leaving it takes the name, Escape does not.
  function nameInput(value, label, done) {
    const input = h("input");
    input.value = value;
    input.setAttribute("aria-label", label);
    let over = false;
    const finish = (ok) => { if (!over) { over = true; done(ok ? input.value.trim() : null); } };
    input.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;       // Enter that only ends a Chinese composition
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.stopPropagation(); finish(false); }
    });
    input.cancel = () => finish(false);
    return input;
  }

  function renameSession(row, s) {
    const input = nameInput(s.title, "Name of the conversation", async (title) => {
      if (title && title !== s.title) {
        const res = await post("/api/sessions/rename", { id: s.id, title: title });
        if (!res.ok) notify(reason(res, "The name was not changed."));
      }
      renaming = null;
      $("session-list").dataset.key = "";
      if (!(await loadSessions())) renderSessions();
    });
    renaming = s.id;
    row.textContent = "";
    row.append(input);
    input.addEventListener("blur", () => input.cancel());
    input.focus();
    input.select();
  }

  function deleteSession(s) {
    question = { title: "Delete this conversation?", text: "\u201c" + s.title + "\u201d is deleted for good. Files it changed stay as they are.",
      options: [["Delete", () => post("/api/sessions/delete", { id: s.id }), true], ["Cancel", null]] };
    closeOnNarrow();
    render();
  }

  // ---------------------------------------------------------------- right-click menu
  let menuOwner = null;
  function showMenu(x, y, items, owner) {
    const menu = $("menu");
    menuOwner = owner;
    menu.textContent = "";
    items.forEach(([name, label, action, danger]) => {
      const b = h("button", danger ? "danger" : "");
      b.append(icon(name), h("span", null, label));
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.addEventListener("click", () => { hideMenu(); action(); });
      menu.append(b);
    });
    menu.hidden = false;
    menu.style.left = Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4)) + "px";
    menu.style.top = Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4)) + "px";
    menu.firstChild.focus();
  }
  function hideMenu(refocus) {
    if ($("menu").hidden) return false;
    $("menu").hidden = true;
    if (refocus && menuOwner && menuOwner.isConnected) menuOwner.focus();
    return true;
  }

  // ---------------------------------------------------------------- choosing a working folder
  let folder = null;                  // GET /api/folders of the folder on the screen
  async function openPicker() {
    $("folders").hidden = false;
    const recent = $("folders-recent");
    recent.textContent = "";
    (hub.recent || []).forEach((path) => {
      const b = h("button", null, L.baseName(path));
      b.type = "button";
      b.title = path;
      b.addEventListener("click", () => useFolder(path));
      recent.append(b);
    });
    if (!(await showFolder((state.session || {}).root))) await showFolder(null);
    $("folders-use").focus();
  }
  function closePicker() { $("folders").hidden = true; $("workspace").focus(); }

  async function showFolder(path) {
    $("folders-error").textContent = "";
    let res, json;
    try {
      res = await fetch("/api/folders" + (path ? "?path=" + encodeURIComponent(path) : ""));
      if (guard.check(res.status)) return false;
      json = await res.json();
    } catch (e) { res = { ok: false }; json = { error: "cannot reach the server" }; }
    if (!res.ok) { $("folders-error").textContent = json.error; return false; }
    folder = json;
    $("folders-path").textContent = L.shortPath(json.path, hub.home);
    $("folders-up").hidden = !json.parent;
    $("folders-use").textContent = "Use \u201c" + (json.path === hub.home ? "Home" : L.baseName(json.path)) + "\u201d";
    $("folders-use").disabled = !json.usable;
    if (!json.usable) $("folders-use").textContent = "Choose a folder";
    const list = $("folders-list");
    list.textContent = "";
    json.folders.forEach((name) => {
      const b = h("button", "folder"), full = json.path.replace(/\/$/, "") + "/" + name;
      b.type = "button";
      b.append(icon("folder"), h("span", null, name));
      b.addEventListener("click", () => showFolder(full));
      b.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        showMenu(e.clientX, e.clientY, [["check", "Use this folder", () => useFolder(full)], ["folder-plus", "New folder", nameFolder],
          ["folder-plus", "New folder inside", async () => { if (await showFolder(full)) nameFolder(); }]], b);
      });
      list.append(b);
    });
    if (!json.folders.length) list.append(h("div", "muted", "No folders in here. Right-click to add one."));
    if (json.more) list.append(h("div", "muted", json.more + " more are not shown"));
    list.scrollTop = 0;
    return true;
  }

  // The new folder is made when its name is entered, and becomes the working folder right away.
  function nameFolder() {
    const list = $("folders-list"), old = list.querySelector(".naming");
    if (old) { old.querySelector("input").focus(); return; }
    $("folders-error").textContent = "";
    const row = h("div", "folder naming");
    const parent = folder.path;
    const input = nameInput("New folder", "Name of the new folder", async (name) => {
      row.remove();
      if (name == null) return;
      const res = await post("/api/folders/new", { parent: parent, name: name });
      if (res.ok) return useFolder(res.json.path);
      nameFolder();
      const again = list.querySelector(".naming input");
      again.value = name;
      again.select();
      $("folders-error").textContent = reason(res, "The folder was not created.");
    });
    row.append(icon("folder"), input);
    list.prepend(row);
    list.scrollTop = 0;
    input.focus();
    input.select();
  }

  async function useFolder(path) {
    const naming = $("folders-list").querySelector(".naming input");
    if (naming && path === folder.path) {           // "Use" while a new folder is being named: that one is meant
      naming.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
      return;
    }
    const res = await newSession(path);
    if (res.ok) $("folders").hidden = true;
    else $("folders-error").textContent = reason(res, "That folder cannot be used.");
  }

  // ---------------------------------------------------------------- the conversation
  function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
  function setMarkdown(el, text) {
    if (el.dataset.text === text) return;
    el.innerHTML = L.renderMarkdown(text);
    el.dataset.text = text;
  }
  function turns() { return state.current ? state.history.concat([state.current]) : state.history; }

  function stepSeconds(card) {
    if (card.seconds != null) return card.seconds;
    const open = card.status === "running" || card.status === "confirming";
    return open && card.started != null ? Math.round((Date.now() - card.started) / 100) / 10 : null;
  }
  function stepState(card) {
    const seconds = stepSeconds(card);
    return [STATUS_TEXT[card.status] || "", seconds == null ? "" : seconds.toFixed(1) + " s"].filter(Boolean).join(", ");
  }

  function makeStepEl(turn, item) {
    const el = h("button", "step");
    el.type = "button";
    el.append(h("span", "step-name"), h("span", "step-args"), h("span", "step-end"));
    el.addEventListener("click", () => { selected = { turn: turns().indexOf(turn), id: item.id }; $("device").classList.add("open"); renderOutput(); render(); });
    return el;
  }
  function updateStep(el, turn, item) {
    const on = selected && selected.id === item.id && turns()[selected.turn] === turn;
    el.className = "step " + item.status + (on ? " selected" : "");
    setText(el.querySelector(".step-name"), item.name);
    const only = Object.keys(item.args || {}).length === 1 ? Object.values(item.args)[0] : null;
    setText(el.querySelector(".step-args"), typeof only === "string" ? only.replace(/\s+/g, " ") : L.summarizeArgs(item.args, 160));
    setText(el.querySelector(".step-end"), stepState(item));
  }

  function makeThinkingEl() {
    const el = h("details", "thinking");
    el.append(h("summary"), h("div", "thinking-body"));
    return el;
  }

  // The text segment of the round that answers is shown as the answer, not as a step.
  function narrationVisible(turn, index) {
    const item = turn.items[index];
    return turn.items.slice(index + 1).some((it) => it.type === "tool" || it.round > item.round);
  }

  function makeTurnView() {
    const v = { root: h("section", "turn"), user: h("div", "user"), files: h("div", "sent-files"), steps: h("details", "steps"), summary: h("summary"),
      list: h("div", "step-list"), error: h("div", "error-card"), answer: h("div", "answer md"), map: new Map(), touched: false };
    v.summary.addEventListener("click", () => { v.touched = true; });       // from here on the user decides what is open
    v.steps.append(v.summary, v.list);
    v.root.append(v.files, v.user, v.steps, v.error, v.answer);
    return v;
  }

  function progressText(turn) {
    if (state.confirms.length) return "Waiting for your answer";
    const p = turn.progress;
    if (!p) return "Working\u2026";
    if (p.at == null) p.at = Date.now();
    const secs = (p.elapsed_s + (Date.now() - p.at) / 1000).toFixed(0);
    return (p.phase === "tools" ? "Running " + (p.tools.join(", ") || "tools") : "Generating") + ", " + secs + " s";
  }

  function renderTurn(turn, live) {
    let view = turnViews.get(turn);
    if (!view) { view = makeTurnView(); turnViews.set(turn, view); }
    if (view.root.dataset.user !== turn.user) {
      view.root.dataset.user = turn.user;
      const asked = L.splitQuestion(turn.user);
      view.user.textContent = asked.text;
      view.user.hidden = !asked.text;
      view.files.textContent = "";
      view.files.hidden = !asked.files.length;
      asked.files.forEach((name) => { const f = h("span"); f.append(icon(L.isPicture(name) ? "picture" : "file"), document.createTextNode(name)); view.files.append(f); });
    }
    const wanted = [];
    turn.items.forEach((item, index) => {
      if (item.type === "text" && !narrationVisible(turn, index)) return;
      let el = view.map.get(item.id);
      if (!el) {
        el = item.type === "tool" ? makeStepEl(turn, item) : item.type === "thinking" ? makeThinkingEl() : h("div", "narration md");
        view.map.set(item.id, el);
      }
      if (item.type === "tool") updateStep(el, turn, item);
      else if (item.type === "thinking") { setText(el.querySelector("summary"), item.done ? "Thought" : "Thinking"); setText(el.querySelector(".thinking-body"), item.text); }
      else setMarkdown(el, item.text);
      wanted.push([item.id, el]);
    });
    const keep = new Set(wanted.map((w) => w[0]));
    view.map.forEach((el, id) => { if (!keep.has(id)) { el.remove(); view.map.delete(id); } });
    wanted.forEach(([, el], i) => { if (view.list.children[i] !== el) view.list.insertBefore(el, view.list.children[i] || null); });

    const summary = L.stepsSummary(turn);
    const line = (live ? progressText(turn) : summary.text) + "|" + summary.problems.join(", ");
    if (view.summary.dataset.line !== line) {
      view.summary.dataset.line = line;
      view.summary.textContent = live ? progressText(turn) : summary.text;
      if (summary.problems.length) view.summary.append(h("span", "problem", summary.problems.join(", ")));
    }
    view.steps.hidden = !live && !wanted.length;
    view.steps.classList.toggle("bare", !wanted.length);
    view.steps.classList.toggle("live", live);
    if (!view.touched) view.steps.open = live;

    const text = turn.answer != null ? turn.answer : turn.streamed;
    view.answer.hidden = !text;
    if (text) setMarkdown(view.answer, text);
    view.answer.classList.toggle("streaming", live && !!text);
    view.error.hidden = !turn.error;
    if (turn.error && view.error.dataset.text !== turn.error) {
      view.error.dataset.text = turn.error;
      view.error.textContent = "";
      view.error.append(h("strong", null, turn.error === "Stopped by the user." ? "Stopped" : "Error"), document.createTextNode(turn.error));
    }
    return view.root;
  }

  // The line between what came back from a saved conversation and what is said now: nothing the model remembers
  // is invisible here.
  const resumedEl = h("div", "resumed");
  function renderResumed() {
    const info = state.resumed;
    const key = JSON.stringify([info, hideRestored]);
    if (!info || resumedEl.dataset.key === key) return;
    resumedEl.dataset.key = key;
    resumedEl.textContent = "";
    const toggle = iconButton(hideRestored ? "down" : "up", hideRestored ? "Show them" : "Hide them");
    const fresh = iconButton("plus", "New conversation");
    toggle.addEventListener("click", () => { hideRestored = !hideRestored; render(); });
    fresh.addEventListener("click", askNewConversation);
    resumedEl.append(h("span", null, "Resumed from " + L.savedWhen(info.saved_at, Date.now()) + ", with " + L.questions(info.questions)), toggle, fresh);
    if (info.summary) {
      const d = h("details");
      d.append(h("summary", null, "Summary of what came before"), h("div", null, String(info.summary)));
      resumedEl.append(d);
    }
  }

  function renderChat() {
    const inner = $("chat-inner");
    renderResumed();
    const old = state.history.filter((t) => t.restored);
    const wanted = (hideRestored ? [] : old).map((t) => renderTurn(t, false));
    if (state.resumed) wanted.push(resumedEl);
    state.history.filter((t) => !t.restored).forEach((t) => wanted.push(renderTurn(t, false)));
    if (state.current) wanted.push(renderTurn(state.current, true));
    const fresh = !wanted.length && !!state.status && !state.held;
    $("empty").hidden = !fresh;
    $("app").classList.toggle("fresh", fresh);
    renderStarters(fresh);
    const known = new Set(wanted);
    Array.from(inner.children).forEach((c) => { if (c.id !== "empty" && !known.has(c)) c.remove(); });
    wanted.forEach((el, i) => { if (inner.children[i + 1] !== el) inner.insertBefore(el, inner.children[i + 1] || null); });
  }

  function renderStarters(fresh) {
    const box = $("starters");
    box.hidden = !fresh;
    if (!fresh) return;
    const name = device && device.available ? L.deviceName(device.model) : "";
    setText($("empty-title"), name ? "What should we do on this " + name + "?" : "What should we do?");
    const list = L.starters(device, (state.session || {}).root);
    const key = JSON.stringify(list);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = "";
    list.forEach((s) => {
      const b = h("button", "starter");
      b.type = "button";
      b.append(icon(s.icon), h("span", null, s.label));
      b.addEventListener("click", () => {
        if (s.prompt == null) return $("attach-input").click();
        if ($("input").value.trim()) return notify("There is text in the message box. Send or clear it first.");
        $("input").value = s.prompt;
        send();
      });
      box.append(b);
    });
  }

  // ---------------------------------------------------------------- attachments
  function files() {
    if (!attached.has(sid)) attached.set(sid, []);
    return attached.get(sid);
  }

  function addFiles(list) {
    const limit = (state.status || {}).upload || { max_bytes: 2e8, max_files: 10 };
    const mine = files(), target = sid;
    Array.from(list).forEach((file) => {
      if (mine.length >= limit.max_files) return notify("At most " + limit.max_files + " files with one message.");
      const item = { name: file.name || "file", size: file.size, path: null, done: 0, error: null, request: null, thumb: null };
      mine.push(item);
      if (file.size > limit.max_bytes) item.error = "Larger than " + Math.round(limit.max_bytes / 1048576) + " MB";
      else uploadFile(file, item, target);
      if (L.isPicture(item.name)) drawThumb(file, item);
    });
    renderAttachments();
    $("input").focus();
  }

  function uploadFile(file, item, target) {
    const request = item.request = new XMLHttpRequest();        // fetch() does not report the progress of an upload
    request.open("POST", "/api/upload?name=" + encodeURIComponent(item.name) + (target ? "&s=" + encodeURIComponent(target) : ""));
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.onprogress = (e) => { item.done = e.total ? e.loaded / e.total : 0; renderAttachments(); };
    request.onloadend = () => {
      if (item.request !== request) return;                     // removed meanwhile
      item.request = null;
      let json = null;
      try { json = JSON.parse(request.responseText); } catch (e) { /* no answer */ }
      if (guard.check(request.status)) return;
      if (request.status === 200 && json) { item.path = json.path; item.name = json.name; } else item.error = (json && json.error) || "Not uploaded";
      renderAttachments();
      renderControls();
    };
    request.send(file);
  }

  async function drawThumb(file, item) {
    try {
      const bitmap = await createImageBitmap(file), side = Math.min(bitmap.width, bitmap.height), canvas = document.createElement("canvas");
      canvas.width = canvas.height = 72;
      canvas.getContext("2d").drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 72, 72);
      bitmap.close();
      item.thumb = canvas;
      $("attachments").dataset.key = "";
      renderAttachments();
    } catch (e) { /* the icon stays */ }
  }

  function removeFile(item) {
    const mine = files();
    mine.splice(mine.indexOf(item), 1);
    if (item.request) { const r = item.request; item.request = null; r.abort(); }
    if (item.path) post("/api/upload/remove", { path: item.path });
    renderAttachments();
    renderControls();
    $("input").focus();
  }

  function renderAttachments() {
    const box = $("attachments"), mine = files();
    const key = JSON.stringify([sid, mine.map((f) => [f.name, f.path, f.error])]);
    box.hidden = !mine.length;
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.textContent = "";
      mine.forEach((f) => {
        const el = h("div", "attachment" + (f.error ? " failed" : "")), text = h("div"), remove = iconButton("close", "Remove " + f.name);
        el.title = f.name;
        text.append(h("span", null, f.name), h("span", "size", f.error || L.fileSize(f.size)));
        remove.addEventListener("click", () => removeFile(f));
        el.append(f.thumb || icon(L.isPicture(f.name) ? "picture" : "file"), text, remove);
        if (!f.path && !f.error) el.append(h("div", "progress"));
        box.append(el);
      });
    }
    mine.forEach((f, i) => { const bar = box.children[i].querySelector(".progress"); if (bar) bar.style.width = Math.round(f.done * 100) + "%"; });
  }

  function wireAttachments() {
    $("attach-btn").addEventListener("click", () => $("attach-input").click());
    $("attach-input").addEventListener("change", () => { addFiles($("attach-input").files); $("attach-input").value = ""; });
    $("input").addEventListener("paste", (e) => {
      const pasted = Array.from(e.clipboardData.files || []);
      if (!pasted.length || e.clipboardData.getData("text/plain")) return;      // copied cells come with a picture of themselves
      e.preventDefault();
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
      addFiles(pasted.map((f) => (f.name === "image.png" ? new File([f], "pasted-" + stamp + ".png", { type: f.type }) : f)));
    });
    const talk = document.querySelector(".talk"), hasFiles = (e) => Array.from((e.dataTransfer || {}).types || []).includes("Files");
    document.addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); talk.classList.add("dropping"); });
    document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) talk.classList.remove("dropping"); });
    document.addEventListener("drop", (e) => {       // anywhere on the page: a missed drop would open the file instead
      if (!hasFiles(e)) return;
      e.preventDefault();
      talk.classList.remove("dropping");
      const items = Array.from(e.dataTransfer.items || []);
      if (items.some((i) => i.webkitGetAsEntry && (i.webkitGetAsEntry() || {}).isDirectory)) return notify("A folder cannot be attached. Attach its files, or a zip.");
      if (state.status && $("folders").hidden && $("login").hidden) addFiles(e.dataTransfer.files);
    });
  }

  // ---------------------------------------------------------------- one step's output
  // String arguments are shown as they are (a file's text with its line breaks), the rest as JSON.
  function argumentBlocks(body, name, args) {
    Object.keys(args || {}).forEach((key) => {
      const command = name === "run_command" && key === "command";
      const value = typeof args[key] === "string" ? args[key] : JSON.stringify(args[key], null, 2);
      if (!command) body.append(h("div", "label", key));
      body.append(h("pre", "mono-block" + (command ? " command" : ""), value));
    });
  }

  function renderOutput() {
    const turn = selected && turns()[selected.turn];
    const card = turn && turn.items.find((it) => it.id === selected.id);
    if (!card) selected = null;
    $("app").classList.toggle("inspecting", !!card);
    $("output").hidden = !card;
    $("device-view").hidden = !!card;
    if (!card) return;
    setText($("output-name"), card.name);
    setText($("output-state"), stepState(card));
    const body = $("output-body");
    const key = JSON.stringify([selected, card.args, card.result, card.images.length]);
    if (body.dataset.key === key) return;
    body.dataset.key = key;
    body.textContent = "";
    argumentBlocks(body, card.name, card.args);
    if (card.result == null) return;
    body.append(h("div", "label", "Result"));
    card.images.forEach((src) => { const img = h("img"); img.src = src; img.alt = "Image from " + card.name; body.append(img); });
    body.append(h("pre", "mono-block", card.result || "(no output)"));
  }

  function closeOutput() { selected = null; renderOutput(); render(); pollDevice(); }

  function nearBottom() {
    const chat = $("chat");
    return chat.scrollHeight - chat.scrollTop - chat.clientHeight < 120;
  }

  // ---------------------------------------------------------------- the rest of the page
  function renderModel() {
    const status = state.status || {};
    const select = $("model");
    const models = status.models || [];
    const current = (status.model || {}).profile || (status.model || {}).name || "";
    const key = JSON.stringify([models, current]);
    if (select.dataset.key !== key) {
      select.dataset.key = key;
      select.textContent = "";
      L.modelGroups(models.length ? models : [{ name: current, local: true, available: true }]).forEach((g) => {
        const group = h("optgroup");
        group.label = g.label;
        g.models.forEach((m) => {
          const option = h("option", null, m.label);
          option.value = m.name;
          option.disabled = !m.available;
          group.append(option);
        });
        select.append(group);
      });
      select.value = current;
    }
    select.hidden = !current;
    select.disabled = state.busy;
    select.title = state.busy ? "The model can be changed when this answer is done" : (status.model || {}).model_url || "";
    const root = (state.session || {}).root;
    $("workspace").hidden = !root;
    if (root) {
      setText($("workspace-name"), L.baseName(root));
      $("workspace").title = "Working folder: " + root + "\nChoose another one for a new conversation";
    }
    const mode = status.permissions && status.permissions.mode;
    setText($("mode"), mode ? MODE_TEXT[mode] || mode : "");
    $("mode").className = "mode " + (mode || "");
  }

  function renderAlerts() {
    const box = $("alerts");
    const messages = state.alerts.concat(localAlerts.map((a) => a.message));
    const key = messages.join("\n");
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = "";
    messages.forEach((m) => box.append(h("div", "alert", m)));
  }

  function renderConfirm() {
    const request = state.confirms[0];
    const card = $("confirm");
    card.hidden = !request;
    if (!request) { card.dataset.id = ""; confirmBusy = false; return; }
    setText($("confirm-sub"), [request.name, request.risk ? request.risk + " risk" : "", state.confirms.length > 1 ? "1 of " + state.confirms.length : ""].filter(Boolean).join(", "));
    if (card.dataset.id === request.id) return;
    card.dataset.id = request.id;
    confirmBusy = false;
    setText($("confirm-title"), L.confirmTitle(request.name));
    const body = $("confirm-body");
    body.textContent = "";
    body.scrollTop = 0;
    argumentBlocks(body, request.name, request.arguments);
    $("confirm-conv").hidden = !request.allow_conversation;
    ["confirm-allow", "confirm-conv", "confirm-deny"].forEach((id) => { $(id).disabled = false; });
    if (!(document.activeElement === $("input") && $("input").value)) $("confirm-deny").focus();     // never under a draft being typed
  }

  function heldQuestion() {
    const model = (state.status || {}).model || {};
    const entry = ((state.status || {}).models || []).find((m) => m.name === model.profile) || {};
    return { key: "held", title: "Continue the saved conversation?",
      text: "From " + L.savedWhen(state.held.saved_at, Date.now()) + ", with " + L.questions(state.held.questions) + ". It was with another server. If you continue, " +
        (entry.server || "the new server") + " receives all of it, including file contents and command output.",
      options: [["Start new", hub.multi ? () => newSession() : () => post("/api/resume", { continue: false }), true], ["Continue", () => post("/api/resume", { continue: true })]] };
  }

  function renderChoice() {
    const card = $("choice");
    const q = state.confirms.length ? null : state.held && !question ? heldQuestion() : question;
    card.hidden = !q;
    if (!q) { card.dataset.key = ""; return; }
    const key = q.title + q.text;
    if (card.dataset.key === key) return;
    card.dataset.key = key;
    setText($("choice-title"), q.title);
    setText($("choice-text"), q.text);
    const box = $("choice-actions");
    box.textContent = "";
    q.options.forEach(([label, action, primary]) => {
      const b = h("button", "btn" + (primary ? " btn-primary" : ""), label);
      b.type = "button";
      b.addEventListener("click", async () => {
        Array.from(box.children).forEach((c) => { c.disabled = true; });
        const res = action ? await action() : null;
        question = null;
        card.dataset.key = "";
        if (res && !res.ok) notify(reason(res, "That did not work."));
        render();
      });
      box.append(b);
    });
    box.firstChild.focus();
  }

  function reason(res, fallback) {
    const error = res.json && res.json.error;
    return error === "busy" ? "An answer is still running. Stop it first." : error || fallback;
  }

  function renderControls() {
    const button = $("send-btn");
    if (state.busy && !busySince) busySince = Date.now();
    if (!state.busy) busySince = 0;
    const label = state.busy ? "Stop" : "Send";
    if (button.title !== label) {
      button.title = label;
      button.setAttribute("aria-label", label);
      $("send-icon").setAttribute("href", state.busy ? "#i-stop" : "#i-send");
    }
    button.classList.toggle("stop", state.busy);
    button.disabled = sending || (!state.busy && (!!state.held || files().some((f) => f.request)));       // not before its files are there
    $("app").classList.toggle("asking", !$("confirm").hidden || !$("choice").hidden);
  }

  function renderDrawer() {
    const drawer = $("drawer");
    if (drawer.hidden) return;
    const status = state.status || {};
    const body = $("drawer-body");
    body.textContent = "";
    const perm = status.permissions || {};
    const model = status.model || {};
    const harness = status.harness || {};
    const section = (title) => { const t = h("h3", null, title); body.append(t); };
    const kv = (pairs) => {
      const dl = h("dl");
      pairs.forEach(([k, v]) => dl.append(h("dt", null, k), h("dd", null, v == null || v === "" ? "–" : String(v))));
      body.append(dl);
    };
    const chips = (list, cls) => {
      const box = h("div", "chips");
      if (!list.length) box.append(h("span", "none", "none"));
      list.forEach((t) => box.append(h("span", "chip " + (cls || ""), t)));
      body.append(box);
    };
    section("Session");
    kv([["Mode", perm.mode], ["Model", model.name], ["Server", model.model_url], ["Context", model.max_model_len ? model.max_model_len + " tokens" : ""],
      ["Version", status.version]]);
    section("Working folders");
    chips(perm.roots || []);
    section("Rules");
    const rules = perm.rules || {};
    const sources = Object.keys(rules);
    let any = false;
    sources.forEach((src) => ["allow", "ask", "deny"].forEach((kind) => {
      (rules[src][kind] || []).forEach((text) => { any = true; body.append(h("div", "chips")); body.lastChild.append(h("span", "chip " + kind, kind + "  " + text),
        h("span", "none", src)); });
    }));
    if (!any) chips([]);
    if ((perm.session || []).length) { section("Allowed for this conversation"); chips(perm.session, "allow"); }
    section("Hard blocks (never allowed)");
    chips(perm.hard_blocks || [], "block");
    section("Plugins");
    chips(harness.plugins || []);
    section("Tools");
    chips(Object.keys(harness.tools || {}));
  }

  // ---------------------------------------------------------------- device panel
  const DEVICE_POLL_MS = 10000;
  let deviceFetchedAt = 0;

  const openFolds = new Set(["containers"]);        // the panel is redrawn every 10 s; what the user opened stays open

  function devicePanelShown() { return $("device-view").getClientRects().length > 0; }

  function pair(label, value, cls) { const r = h("div", "kv " + (cls || "")); r.append(h("span", null, label), h("span", null, value)); return r; }

  function drawDevice(d) {
    const view = device = L.deviceView(d);
    if ($("app").classList.contains("fresh")) renderStarters(true);
    const body = $("device-body");
    const focused = document.activeElement && body.contains(document.activeElement) ? document.activeElement.parentNode.dataset.fold : null;
    body.textContent = "";
    if (!view.available) { body.append(h("p", "muted", "No device information on this setup.")); return; }
    if (view.attention.length) {
      const box = h("div", "attention");
      box.append(h("strong", null, view.attention.length === 1 ? "1 thing to look at" : view.attention.length + " things to look at"));
      view.attention.forEach((a) => box.append(pair(a.label, a.text)));
      body.append(box);
    }
    const memory = h("div"), free = h("div", "free", view.memory.free), track = h("div", "bar " + view.memory.level), fill = h("div");
    free.append(h("small", null, "GiB of " + view.memory.total));
    fill.style.width = Math.max(0, Math.min(100, view.memory.percent || 0)) + "%";      // CSSOM, not a style attribute: allowed by the CSP
    track.append(fill);
    memory.append(h("div", "label", "Free memory"), free, track, h("div", "label", view.memory.used + " GiB used"));
    const figures = h("div", "figures");
    const load = (key) => { const b = view.bars.find((x) => x.key === key); return b.percent == null ? "\u2014" : Math.round(b.percent) + "%"; };
    [["GPU", load("gpu")], ["CPU", load("cpu")], ["Hottest", view.hottest], ["Power", view.totalPower]].forEach(([label, value]) => {
      const f = h("div"); f.append(h("span", "label", label), h("b", null, value)); figures.append(f);
    });
    const folds = h("div");
    const fold = (id, title, rows) => {
      const el = h("details", "fold"), content = h("div");
      el.dataset.fold = id;
      el.open = openFolds.has(id);
      el.addEventListener("toggle", () => { if (el.isConnected) openFolds[el.open ? "add" : "delete"](id); });
      content.append(...(rows.length ? rows : [h("div", "muted", "Nothing reported")]));
      const summary = h("summary", null, title);
      el.append(summary, content);
      folds.append(el);
      if (focused === id) setTimeout(() => summary.focus({ preventScroll: true }), 0);
    };
    const usage = (b) => pair(b.label, (b.percent == null ? "" : Math.round(b.percent) + "%, ") + b.text, b.level);
    const running = (view.containers || []).filter((c) => c.running).length;
    fold("containers", view.containers == null ? "Containers" : "Containers, " + running + " running", (view.containers || []).map((c) => { const r = pair(c.name, c.status, "container" + (c.running ? " up" : "")); r.title = c.image; return r; }));
    fold("storage", "Load and storage", view.bars.concat(view.disks).map(usage));
    fold("sensors", "Sensors", view.temps.map((t) => pair(t.name, t.text, t.level)).concat(view.rails.map((p) => pair(p.name, p.text))));
    fold("about", "About this device", [pair("Model", view.model), pair("L4T", view.l4t), pair("Power mode", view.powerMode), pair("Up", view.uptime)]);
    fold("session", "This conversation", view.session.map((p) => pair(p.label, p.value)));
    body.append(memory, figures, folds);
  }

  async function pollDevice() {
    if (guard.lost || document.hidden || (device && !devicePanelShown())) return;       // once anyway: the empty page names the device
    try {
      const res = await fetch(url("/api/device"));
      if (guard.check(res.status) || !res.ok) return;
      drawDevice(await res.json());
      deviceFetchedAt = Date.now();
      $("device-age").textContent = "Updated " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch (e) { /* the last picture stays */ }
  }

  function startDevicePolling() {
    pollDevice();
    deviceTimer = setInterval(pollDevice, DEVICE_POLL_MS);       // pollDevice itself skips a hidden tab
    document.addEventListener("visibilitychange", () => {
      if (!guard.lost && !document.hidden && Date.now() - deviceFetchedAt > DEVICE_POLL_MS / 2) pollDevice();
    });
  }

  function draw() {
    renderAttachments(); renderModel(); renderAlerts(); renderConfirm(); renderChoice(); renderControls(); renderChat(); renderOutput();
  }

  function fullRender() {
    question = null;
    renderDrawer();
    draw();
    $("chat").scrollTop = $("chat").scrollHeight;
  }

  function render() {
    renderQueued = false;
    const follow = nearBottom();
    draw();
    if (follow) $("chat").scrollTop = $("chat").scrollHeight;
  }

  function schedule() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(render);
  }

  // ---------------------------------------------------------------- user actions
  async function send() {
    const input = $("input");
    const text = input.value.trim();
    const mine = files();
    if ((!text && !mine.length) || state.busy || sending || state.held || mine.some((f) => f.request)) return;
    if (mine.some((f) => f.error)) return notify("Remove the file that was not uploaded first.");
    const target = sid;      // a second click while the first POST is in flight
    sending = true;
    $("send-btn").disabled = true;
    try {
      const res = await post("/api/ask", mine.length ? { text: text, files: mine.map((f) => f.path) } : { text: text });
      if (res.ok) {
        attached.delete(target);
        if (sid === target) { input.value = ""; autosize(); renderAttachments(); } else drafts.delete(target);
      }
      else notify(reason(res, "The question was not sent."));
    } finally {
      sending = false;
      renderControls();
    }
  }

  async function answerConfirm(answer) {
    const request = state.confirms[0];
    if (!request || confirmBusy) return;
    confirmBusy = true;
    ["confirm-allow", "confirm-conv", "confirm-deny"].forEach((id) => { $(id).disabled = true; });
    const res = await post("/api/confirm", { id: request.id, answer: answer });
    if (!res.ok && res.status !== 404) notify((res.json && res.json.error) || "The answer was not sent.");
    if (!res.ok) {    // already answered, timed out or stopped: the page is told by confirm_resolved; re-arm in case it is not
      confirmBusy = false;
      ["confirm-allow", "confirm-conv", "confirm-deny"].forEach((id) => { $(id).disabled = false; });
    }
  }

  function sendOrStop() {
    if (!state.busy) return send();
    if (Date.now() - busySince > STOP_GUARD_MS) post("/api/stop");
  }

  async function changeModel() {
    const select = $("model");
    const name = select.value;
    const res = await post("/api/model", { name: name });       // done: every page is told to load a new snapshot
    if (res.ok) return;
    select.value = ((state.status || {}).model || {}).profile || "";
    if (res.json && res.json.error === "choose") {
      question = { title: "Send this conversation to another server?",
        text: res.json.server + " would receive everything said so far, including file contents and command output.",
        options: [["Switch and start new", hub.multi ? () => newSession(null, name) : () => post("/api/model", { name: name, fresh: true }), true],
          ["Switch and continue", () => post("/api/model", { name: name, fresh: false })], ["Cancel", null]] };
      render();
    } else notify(reason(res, "The model was not changed."));
  }

  function askNewConversation() {
    if (hub.multi) { newSession(); return; }        // the old one stays in the list
    question = { title: "Start a new conversation?", text: "The model forgets everything said so far, and the saved copy is deleted.",
      options: [["Start new", () => post("/api/reset"), true], ["Cancel", null]] };
    render();
  }

  function autosize() {
    const input = $("input");
    input.style.height = "auto";           // CSSOM, not a style attribute in the HTML: allowed by the CSP
    input.style.height = Math.min(input.scrollHeight, 200) + "px";
  }

  async function openDrawer() {
    $("drawer").hidden = false;
    renderDrawer();
    try {
      const res = await fetch(url("/api/status"));
      if (res.ok) { state.status = await res.json(); renderModel(); renderDrawer(); }
    } catch (e) { /* the snapshot's copy is shown */ }
  }

  function wire() {
    $("send-btn").addEventListener("click", sendOrStop);
    $("model").addEventListener("change", changeModel);
    $("output-back").addEventListener("click", closeOutput);
    $("input").addEventListener("input", autosize);
    $("input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
    });
    $("clear-btn").addEventListener("click", askNewConversation);
    $("status-btn").addEventListener("click", () => { if ($("drawer").hidden) openDrawer(); else $("drawer").hidden = true; });
    $("device-btn").addEventListener("click", () => { $("device").classList.add("open"); closeOutput(); });
    $("device-close").addEventListener("click", () => $("device").classList.remove("open"));
    $("drawer-close").addEventListener("click", () => { $("drawer").hidden = true; });
    $("confirm-allow").addEventListener("click", () => answerConfirm("allow"));
    $("confirm-conv").addEventListener("click", () => answerConfirm("allow_conversation"));
    $("confirm-deny").addEventListener("click", () => answerConfirm("deny"));
    $("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await post("/api/login", { token: $("login-token").value.trim() });
      if (res.ok) location.reload();
      else $("login-error").textContent = (res.json && res.json.error) || "Login failed.";
    });
    wireAttachments();
    $("sessions-btn").addEventListener("click", toggleSessions);
    $("new-btn").addEventListener("click", () => newSession());
    $("workspace").addEventListener("click", openPicker);
    $("folders-close").addEventListener("click", closePicker);
    $("folders-up").addEventListener("click", () => showFolder(folder.parent));
    $("folders-new").addEventListener("click", nameFolder);
    $("folders-use").addEventListener("click", () => useFolder(folder.path));
    $("folders-list").addEventListener("contextmenu", (e) => {
      if (e.target.tagName === "INPUT") return;
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [["folder-plus", "New folder", nameFolder]], $("folders-list"));
    });
    document.addEventListener("pointerdown", (e) => { if (!$("menu").contains(e.target)) hideMenu();
      if (!$("sessions").contains(e.target) && !$("menu").contains(e.target) && e.target !== $("sessions-btn")) closeOnNarrow();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !hideMenu(true) && !$("folders").hidden) closePicker();
    });
    window.addEventListener("hashchange", () => { const id = location.hash.slice(1); if (hub.multi && id && id !== sid) openSession(id); });
    setInterval(() => { if (state.busy) schedule(); }, 500);   // the running clocks
  }

  async function start() {
    wire();
    while (!(await loadSessions())) {
      if (guard.lost) return;                       // the access code is asked for
      setConnected(false);
      await new Promise((done) => setTimeout(done, RETRY_MS));
    }
    $("sessions-btn").hidden = !hub.multi;
    let shown = !narrow();
    try { shown = shown && localStorage.getItem("eh-sessions") !== "0"; } catch (e) { /* shown */ }
    showSessions(shown);
    if (hub.multi) {
      sid = location.hash.slice(1);                 // a reload stays in its conversation
      const id = sid;
      const known = id && (await sessionExists());
      sid = "";
      if (known) openSession(id); else await newSession();
    } else connect();
    startDevicePolling();
  }
  start();
})();
