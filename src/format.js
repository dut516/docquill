// Builds docstring text in Google, NumPy or Sphinx style.
// With snippet=true the placeholders become VS Code tab stops (${n:...}).
// omitTypes=true leaves out types that the signature already states with type hints.
'use strict';

const esc = (s) => String(s).replace(/[$}\\]/g, (c) => '\\' + c);

function makePh(snippet) {
  let n = 0;
  return (text) => (snippet ? `\${${++n}:${esc(text)}}` : text);
}

function paramLabel(p) {
  if (p.kind === 'args') return '*' + p.name;
  if (p.kind === 'kwargs') return '**' + p.name;
  return p.name;
}

// One parameter entry as lines (no section header). Shared with sync.js.
function paramEntry(p, style, { ph = (x) => x, t = (x) => x, omitTypes = false, attributes = false } = {}) {
  const type = omitTypes ? null : p.type;
  if (style === 'numpy') {
    const head = paramLabel(p) + (type ? ' : ' + t(type) : '') + (p.default ? (type ? ', optional' : ' : optional') : '');
    return [head, '    ' + ph('_description_') + (p.default ? `, by default ${t(p.default)}` : '')];
  }
  if (style === 'sphinx') {
    const k = attributes ? 'ivar' : 'param';
    const tk = attributes ? 'vartype' : 'type';
    const out = [`:${k} ${p.name}: ${ph('_description_')}${p.default ? `, defaults to ${t(p.default)}` : ''}`];
    if (type) out.push(`:${tk} ${p.name}: ${t(type)}${p.default ? ', optional' : ''}`);
    return out;
  }
  return [`    ${paramLabel(p)}${type ? ` (${t(type)})` : ''}: ${ph('_description_')}${p.default ? `. Defaults to ${t(p.default)}.` : ''}`];
}

function sectionHeader(style, attributes) {
  if (style === 'numpy') return attributes ? ['Attributes', '----------'] : ['Parameters', '----------'];
  if (style === 'sphinx') return [];
  return [attributes ? 'Attributes:' : 'Args:'];
}

// sig: from parse.findSignature (classes via parse.enrich); body: from parse.analyzeBody
function build(sig, body, { style = 'google', snippet = false, quote = '"""', omitTypes = false } = {}) {
  const ph = makePh(snippet);
  const t = (x) => (snippet ? esc(x) : x);
  const summary = ph('_summary_');
  const lines = [];
  const params = sig.params || [];
  const attributes = sig.paramSection === 'Attributes';
  const ret = sig.kind === 'def' && (sig.returns ? sig.returns !== 'None' : body.returnsValue) && !body.yields;
  const retType = sig.returns && sig.returns !== 'None' ? sig.returns : null;
  const showRetType = retType && !omitTypes;
  const yieldType = body.yields ? (/^(?:Iterator|Generator|Iterable|AsyncIterator|AsyncGenerator)\[([^,\]]+)/.exec(sig.returns || '') || [])[1] || null : null;
  const opts = { ph, t, omitTypes, attributes };

  lines.push(summary);
  if (style === 'numpy') {
    if (params.length) {
      lines.push('', ...sectionHeader('numpy', attributes));
      for (const p of params) lines.push(...paramEntry(p, 'numpy', opts));
    }
    if (ret) lines.push('', 'Returns', '-------', retType ? t(retType) : ph('_type_'), '    ' + ph('_description_'));
    if (body.yields) lines.push('', 'Yields', '------', yieldType ? t(yieldType) : ph('_type_'), '    ' + ph('_description_'));
    if (body.raises.length) {
      lines.push('', 'Raises', '------');
      for (const r of body.raises) lines.push(t(r), '    ' + ph('_description_'));
    }
  } else if (style === 'sphinx') {
    const fields = [];
    for (const p of params) fields.push(...paramEntry(p, 'sphinx', opts));
    for (const r of body.raises) fields.push(`:raises ${t(r)}: ${ph('_description_')}`);
    if (body.yields) fields.push(`:yield: ${ph('_description_')}`);
    if (ret) {
      fields.push(`:return: ${ph('_description_')}`);
      if (!retType || !omitTypes) fields.push(`:rtype: ${retType ? t(retType) : ph('_type_')}`);
    }
    if (fields.length) lines.push('', ...fields);
  } else {
    if (params.length) {
      lines.push('', ...sectionHeader('google', attributes));
      for (const p of params) lines.push(...paramEntry(p, 'google', opts));
    }
    if (ret) lines.push('', 'Returns:', `    ${showRetType ? t(retType) + ': ' : ''}${ph('_description_')}`);
    if (body.yields) lines.push('', 'Yields:', `    ${yieldType && !omitTypes ? t(yieldType) + ': ' : ''}${ph('_description_')}`);
    if (body.raises.length) {
      lines.push('', 'Raises:');
      for (const r of body.raises) lines.push(`    ${t(r)}: ${ph('_description_')}`);
    }
  }
  return wrap(lines, quote);
}

function wrap(lines, quote) {
  if (lines.length === 1) return [quote + lines[0] + quote];
  return [quote + lines[0], ...lines.slice(1), quote];
}

// Indent every non-empty line.
function indent(lines, ind) {
  return lines.map((l) => (l ? ind + l : '')).join('\n');
}

module.exports = { build, indent, paramEntry, sectionHeader, paramLabel };
