// Minimal Markdown -> HTML for chat answers (bold, italic, inline code, code blocks, headings,
// bulleted/numbered lists, rules, paragraphs). No external library: the page must work offline.
//
// Input must ALREADY be HTML-escaped - the server's escape_html() (history text) or grid.js's
// escapeHTML() (live streamed text) - so every '<' '>' '&' '"' "'" in the model's output is an
// entity and the only raw tag present is the '<br/>' those escapers use for newlines. This
// function only ever adds its own fixed tags around that escaped text, so model output can
// never inject HTML through it.

function renderMarkdownInline(text) {
  // inline code first, so '*' or '_' inside `...` is left alone
  return text.split(/(`[^`]+`)/).map(function(part) {
    if (part.length > 2 && part[0] === '`' && part[part.length - 1] === '`')
      return '<code>' + part.slice(1, -1) + '</code>';
    return part
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/__(.+?)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?![*\w])/g, '$1<em>$2</em>');
  }).join('');
}

const MD_ROW = /^\s*\|.*\|\s*$/;
const MD_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function markdownCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => renderMarkdownInline(c.trim()));
}

function renderMarkdown(escaped) {
  const lines = String(escaped).replace(/<br\/>/g, '\n').split('\n');
  const out = [];
  let paragraph = [];     // consecutive plain lines, joined with <br/>
  let list = null;        // {tag: 'ul'|'ol', items: []}
  let code = null;        // lines inside a ``` fence

  function flushParagraph() {
    if (paragraph.length) out.push('<p>' + paragraph.map(renderMarkdownInline).join('<br/>') + '</p>');
    paragraph = [];
  }
  function flushList() {
    if (list) out.push(`<${list.tag}>` + list.items.map(i => '<li>' + renderMarkdownInline(i) + '</li>').join('') + `</${list.tag}>`);
    list = null;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (code === null && MD_ROW.test(line) && i + 1 < lines.length && MD_SEPARATOR.test(lines[i + 1])) {
      // a table: header row, separator, then rows while lines look like rows (AI Support answers, 2026-12-03)
      flushParagraph(); flushList();
      const head = markdownCells(line), rows = [];
      i += 2;
      while (i < lines.length && MD_ROW.test(lines[i])) rows.push(markdownCells(lines[i++]));
      i--;
      out.push('<table class="md-table"><thead><tr>' + head.map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>' +
               rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if (code !== null) {
      if (/^\s*```/.test(line)) {
        out.push('<pre class="md-code"><code>' + code.join('\n') + '</code></pre>');
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (/^\s*```/.test(line)) {
      flushParagraph(); flushList();
      code = [];
      continue;
    }
    let m;
    if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/))) {
      flushParagraph(); flushList();
      out.push('<div class="md-heading">' + renderMarkdownInline(m[2]) + '</div>');
    } else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushParagraph(); flushList();
      out.push('<hr class="md-rule">');
    } else if ((m = line.match(/^\s*[-*•+]\s+(.*)$/))) {
      flushParagraph();
      if (!list || list.tag !== 'ul') { flushList(); list = {tag: 'ul', items: []}; }
      list.items.push(m[1]);
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushParagraph();
      if (!list || list.tag !== 'ol') { flushList(); list = {tag: 'ol', items: []}; }
      list.items.push(m[1]);
    } else if (line.trim() === '') {
      flushParagraph(); flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  if (code !== null) out.push('<pre class="md-code"><code>' + code.join('\n') + '</code></pre>');  // unclosed fence while streaming
  flushParagraph(); flushList();
  return out.join('');
}

if (typeof module !== 'undefined') module.exports = {renderMarkdown};
