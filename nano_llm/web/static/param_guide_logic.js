// Parameter hints for the node dialogs (grid.js addPluginDialog) - pure functions, tested with node
// (tests/js/param_guide_logic.test.js). Spec docs/superpowers/specs/2026-12-16-param-guidance-design.md §5.4.
//
// recs is GET /api/type_hints' "recommendations": {by, values: {<value of field `by`>: {param: rec}}, ranges}.
// A rec is {value, kind: "exact" | "at_least", tested_on, reason, blocked}. Hints only inform: nothing is refused.

function coerce(raw, type) {
  if (raw === null || raw === undefined) return null;
  if (type === 'boolean') return raw === true || raw === 'true';
  const text = String(raw).trim();
  if (text === '') return null;
  if (type === 'integer' || type === 'number') {
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  }
  return raw;
}

// a value that is not a key but contains exactly one key's match strings (the node's builtin_spec rule), or null
function _matchedKey(match, value) {
  if (!match || typeof value !== 'string') return null;
  const hits = Object.keys(match).filter((k) => (match[k] || []).some((m) => m && value.includes(m)));
  return hits.length === 1 ? hits[0] : null;
}

// parameters (optional): the type info; a fixed `recommended` there is an exact recommendation wherever no
// machine or model dependent one covers the parameter (stage-1 review)
function activeRecommendations(recs, values, parameters) {
  let active = {};
  if (recs && recs.values) {
    const key = recs.by ? values[recs.by] : null;
    active = {...(recs.values[String(key)] || recs.values[_matchedKey(recs.match, key)] || {})};
  }
  for (const [param, spec] of Object.entries(parameters || {}))
    if (spec && spec.recommended !== undefined && spec.recommended !== null && !(param in active))
      active[param] = {value: spec.recommended, kind: 'exact'};
  return active;
}

function _num(x) {
  return String(Number(x));
}

function _rangeLabel(range) {
  if (!range) return null;
  if (range.range) return range.range;
  const lo = range.min, hi = range.max;
  if (lo != null && hi != null) return `${_num(lo)}–${_num(hi)}`;
  if (lo != null) return `${_num(lo)} or more`;
  if (hi != null) return `up to ${_num(hi)}`;
  return null;
}

function _wantsChange(rec, value) {
  if (!rec || rec.blocked || rec.value === undefined || rec.value === null || value === null) return false;
  if (rec.kind === 'at_least') return typeof value === 'number' && value < rec.value;
  return value !== rec.value;
}

function hintFor(param, rec, raw, type, range) {
  const value = coerce(raw, type);
  if (rec && rec.blocked) return {level: 'danger', text: rec.blocked};
  if (_wantsChange(rec, value)) {
    const at = rec.kind === 'at_least' ? 'at least ' : '';
    const where = rec.tested_on ? ` (tested on ${rec.tested_on})` : '';
    return {level: 'warning', text: `Recommended: ${at}${rec.value}${where}`};
  }
  if (typeof value === 'number' && range &&
      ((range.min != null && value < range.min) || (range.max != null && value > range.max)))
    return {level: 'warning', text: `Outside the usual range (${_rangeLabel(range)})`};
  return {level: null, text: ''};
}

function applyList(recs, values, types, parameters) {
  const active = activeRecommendations(recs, values, parameters);
  const out = [];
  for (const [param, rec] of Object.entries(active)) {
    // exactly the fields hintFor() shows a recommendation on (an empty field shows none)
    if (_wantsChange(rec, coerce(values[param], (types || {})[param])))
      out.push({param, value: rec.value});
  }
  return out;
}

function rangeBounds(param, staticBounds, recRanges) {
  const dynamic = (recRanges || {})[param];
  const base = staticBounds || {};
  if (!dynamic) return {...(base.min != null ? {min: base.min} : {}), ...(base.max != null ? {max: base.max} : {})};
  return {...(dynamic.min != null ? {min: dynamic.min} : {}), ...(dynamic.max != null ? {max: dynamic.max} : {})};
}

function rangeText(param, staticRange, recRanges) {
  const dynamic = (recRanges || {})[param];
  if (dynamic) return _rangeLabel(dynamic);
  return staticRange || null;
}

// rows of the settings dialog's read-only Load-time settings: initParams is the type's init parameters (order,
// display names), values the node's state "load_time_values" {param: {value, default}}
function loadTimeRows(initParams, values) {
  if (!values) return [];
  return Object.keys(initParams || {}).filter(p => p in values).map(p => ({
    param: p, display: initParams[p].display_name || p, value: values[p].value, isDefault: !!values[p].default,
    ...(values[p].note ? {note: values[p].note} : {})}));
}

// The short line under a field: the scope tag (e.g. "Own input only"), then the unit and the range.
function metaParts(param) {
  return [param.scope, param.unit, param.range].filter(x => x);
}

if (typeof module !== 'undefined')
  module.exports = {coerce, activeRecommendations, hintFor, applyList, rangeText, rangeBounds, loadTimeRows, metaParts};
