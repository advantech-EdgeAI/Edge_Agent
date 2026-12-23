// Option lists for the plugin add/config dialogs (grid.js addPluginDialog) - pure functions, tested with
// node (tests/js/dialog_options.test.js). Spec docs/superpowers/specs/2026-11-06-camera-picker-design.md §4.2, §4.4.
//
// An option is a string, or {value, label}: the dialog shows the label and submits the value (a camera
// shows its model; the preset stores its /dev/v4l/by-id path).

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function optionValue(o) {
  return (o !== null && typeof o === 'object') ? o.value : o;
}

function optionLabel(o) {
  return (o !== null && typeof o === 'object') ? (o.label ?? o.value) : o;
}

// A field with an add window (type hint add_dialog, the vLLM model) ends with this entry; choosing it opens the
// window instead of selecting it (grid.js bindAddOption).
const ADD_OPTION_VALUE = '__add_option__';

// <option> list for a <select>. With allowCustom (a free-text 'suggestions' field), a default that is not
// among the options (a typed-in file path, the /dev/video0 placeholder with no camera connected) is added
// first and selected, so the field shows it; a fixed 'options' list keeps choosing only from its options.
function buildOptionsHtml(options, defaultValue, allowCustom = true, addLabel = null) {
  const hasDefault = defaultValue !== undefined && defaultValue !== null && defaultValue !== '';
  const values = (options || []).map(o => String(optionValue(o)));
  let html = '';
  if (allowCustom && hasDefault && !values.includes(String(defaultValue))) {
    const v = escapeHtml(defaultValue);
    html += `<option value="${v}" selected="selected">${v}</option>\n`;
  }
  for (const o of (options || [])) {
    const value = String(optionValue(o));
    const selected = (hasDefault && value === String(defaultValue)) ? ' selected="selected"' : '';
    html += `<option value="${escapeHtml(value)}"${selected}>${escapeHtml(optionLabel(o))}</option>\n`;
  }
  if (addLabel)
    html += `<option value="${ADD_OPTION_VALUE}">${escapeHtml(addLabel)}</option>\n`;
  return html;
}

// The parameters whose options are re-read when the dialog opens (only these show Detecting…).
function liveFields(parameters) {
  return Object.entries(parameters || {})
    .filter(([name, p]) => !p.hidden && ('options' in p || 'suggestions' in p))
    .map(([name]) => name);
}

// For each parameter with options/suggestions in a fresh /api/type_hints reply: the new <option> list
// and the escaped help text, so an open dialog's selects can be updated in place (§4.4).
function liveSelectUpdates(parameters) {
  const updates = [];
  for (const [param, p] of Object.entries(parameters || {})) {
    if (p.hidden) continue;
    const options = ('options' in p) ? p.options : (('suggestions' in p) ? p.suggestions : null);
    if (options === null) continue;
    const addLabel = p.add_dialog ? p.add_dialog.label : null;
    updates.push({param, html: buildOptionsHtml(options, p.default, !('options' in p), addLabel), help: p.help ? escapeHtml(p.help) : ''});
  }
  return updates;
}

// GET /api/type_hints/<type>: {parameters, recommendations, machine} (param-guidance spec §5.3); null when it
// fails or takes longer than timeoutMs
async function fetchTypeHints(type, timeoutMs = 3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const reply = await fetch(`/api/type_hints/${encodeURIComponent(type)}`, {signal: controller.signal});
    if (!reply.ok) return null;
    return await reply.json();
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// The load-time section of every node's settings is built when a preset loads: one read per type, not one per
// node (param-guidance minor M7). Shared for maxAgeMs; a failed read is not kept. Add dialogs keep reading fresh
// (fetchTypeHints), since their options (cameras) can change.
const typeHintsCache = new Map();

function cachedTypeHints(type, maxAgeMs = 30000) {
  const hit = typeHintsCache.get(type);
  if (hit && Date.now() - hit.at <= maxAgeMs)
    return hit.reply;
  const reply = fetchTypeHints(type).then(r => {
    if (r === null && typeHintsCache.get(type) === entry)
      typeHintsCache.delete(type);
    return r;
  });
  const entry = {at: Date.now(), reply};
  typeHintsCache.set(type, entry);
  return reply;
}

function clearTypeHintsCache() {
  typeHintsCache.clear();
}

async function fetchLiveParameters(type, timeoutMs = 3000) {
  const reply = await fetchTypeHints(type, timeoutMs);
  return (reply && reply.parameters) || null;
}

// What Okay sends. `current` and `shown` map a field to the text it holds now and the text the dialog last filled
// in (setStateDict). Settings of a running node (stage 'config'): only the fields the operator changed; one the
// dialog never filled in counts as changed. (2026-12-01: every field went out, re-setting models and cameras.)
// A cleared field is sent ('' or null) when the parameter may be empty (empty_ok, param_guide.py); otherwise a
// running node keeps its value and the field's label is in `refused`, and a new node gets the default.
function dialogValues(stage, parameters, current, shown) {
  const args = {}, refused = [];
  for (const key in current) {
    const param = parameters[key], text = current[key];
    const numeric = param.type === 'integer' || param.type === 'number';
    if (text === '') {
      const before = stage === 'init' ? param.default : shown[key];
      if (before === undefined || before === null || before === '')
        continue;
      if (param.empty_ok)
        args[key] = numeric ? null : '';
      else if (stage !== 'init')
        refused.push(param.display_name || key);
    }
    else if (stage === 'init' || !(key in shown) || text !== shown[key])
      args[key] = numeric ? Number(text) : text;
  }
  return {args, refused};
}

// '' when name looks like a HuggingFace repo (org/name), else what to tell the operator.
function hfRepoNameError(name) {
  const s = String(name || '').trim();
  if (!s)
    return 'Enter a model name.';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s) || s.includes('..'))
    return 'Use the form org/name, for example Qwen/Qwen3-VL-2B-Instruct.';
  return '';
}

if (typeof module !== 'undefined')
  module.exports = {liveFields, escapeHtml, optionValue, optionLabel, buildOptionsHtml, liveSelectUpdates, fetchLiveParameters, fetchTypeHints, cachedTypeHints, clearTypeHintsCache,
                    dialogValues, ADD_OPTION_VALUE, hfRepoNameError};
