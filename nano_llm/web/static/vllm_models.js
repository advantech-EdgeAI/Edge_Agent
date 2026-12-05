// "My models" in a vLLM node's settings: verify the loaded model, allow a model's repo code, delete the
// customer's own models (docs/superpowers/specs/2026-12-02-custom-vllm-models-design.md §5, §5b, §6).
// The node sends custom_models / model_status in its state_dict; the buttons call its methods over the
// websocket ({<node>: {verify_model | allow_remote_code | delete_custom_model: {...}}}).

const VLLM_STATUS_TEXT = {unverified: 'unverified', verified: 'verified', failed: 'failed verification'};

function vllmEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function modelRows(customModels) {
  return (customModels || []).map(m => ({
    key: m.key, label: `${m.key} (${VLLM_STATUS_TEXT[m.status] || m.status})`, deletable: true}));
}

function modelSectionHtml(state, nodeName) {
  const status = state.model_status || {};
  let html = `<hr/><h6>Model</h6>
    <div class="mb-2"><small>${vllmEsc(status.key || '')} (${status.source === 'custom' ? 'added by you' : 'built-in'})</small></div>`;
  if (status.phase === 'needs_trust') {
    html += `<div class="alert alert-warning p-2 mb-2"><small>This model runs Python code from its repo
      (huggingface.co/${vllmEsc(status.key || '')}). Allow it only if you trust the source.</small><br/>
      <button type="button" class="btn btn-sm btn-warning mt-1" data-action="allow">Allow and load</button></div>`;
  }
  html += `<button type="button" class="btn btn-sm btn-secondary mb-3" data-action="verify">Verify this model</button>
    <h6>My models</h6>`;
  const rows = modelRows(state.custom_models);
  if (!rows.length)
    return html + `<div><small>No models added yet: type any HuggingFace name in the model field when adding a vLLM node.</small></div>`;
  html += rows.map(r => `
    <div class="d-flex align-items-center mb-1">
      <small class="flex-grow-1">${vllmEsc(r.label)}</small>
      <button type="button" class="btn btn-sm btn-outline-danger" data-action="delete" data-key="${vllmEsc(r.key)}">Delete</button>
    </div>`).join('');
  html += `<div class="form-check mt-1"><input class="form-check-input" type="checkbox" id="${vllmEsc(nodeName)}_vllm_delete_files">
    <label class="form-check-label" for="${vllmEsc(nodeName)}_vllm_delete_files"><small>Also delete downloaded files</small></label></div>`;
  return html;
}

// Browser only: add the section to the node's settings dialog and keep it in step with its state.
function attachVllmModelsSection(nodeName) {
  const dialog = document.getElementById(`${nodeName}_config_dialog`);
  if (!dialog || dialog.querySelector('.vllm-models-section'))
    return;
  const section = document.createElement('div');
  section.className = 'vllm-models-section';
  dialog.querySelector('.modal-body').appendChild(section);
  addStateListener(nodeName, function(state) {
    if ('custom_models' in state)
      section.innerHTML = modelSectionHtml(state, nodeName);
  });
  section.addEventListener('click', function(event) {
    const button = event.target.closest('button[data-action]');
    if (!button)
      return;
    const action = button.dataset.action;
    if (action === 'verify')
      sendWebsocket({[nodeName]: {'verify_model': {}}});
    else if (action === 'allow')
      sendWebsocket({[nodeName]: {'allow_remote_code': {}}});
    else if (action === 'delete') {
      const files = document.getElementById(`${nodeName}_vllm_delete_files`)?.checked || false;
      if (confirm(`Remove ${button.dataset.key} from your models${files ? ' and delete its downloaded files' : ''}?`))
        sendWebsocket({[nodeName]: {'delete_custom_model': {'key': button.dataset.key, 'files': files}}});
    }
  });
}

if (typeof module !== 'undefined')
  module.exports = {modelRows, modelSectionHtml};
