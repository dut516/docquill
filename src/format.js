// Builds docstring text in Google, NumPy or Sphinx style.
// With snippet=true the placeholders become VS Code tab stops (${n:...}).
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

// sig: from parse.findSignature; body: from parse.analyzeBody
function build(sig, body, { style = 'google', snippet = false, quote = '"""' } = {}) {
  const ph = makePh(snippet);
  const t = (x) => (snippet ? esc(x) : x);
  const summary = ph('_summary_');
  const lines = [];
  const params = sig.params || [];
  const ret = sig.kind === 'def' && (sig.returns ? sig.returns !== 'None' : body.returnsValue) && !body.yields;
  const retType = sig.returns && sig.returns !== 'None' ? sig.returns : null;
  const yieldType = body.yields ? (/^(?:Iterator|Generator|Iterable|AsyncIterator|AsyncGenerator)\[([^,\]]+)/.exec(sig.returns || '') || [])[1] || null : null;

  if (style === 'numpy') {
    lines.push(summary);
    if (params.length) {
      lines.push('', 'Parameters', '----------');
      for (const p of params) {
        const head = paramLabel(p) + (p.type ? ' : ' + t(p.type) : '') + (p.default ? (p.type ? ', optional' : ' : optional') : '');
        lines.push(head, '    ' + ph('_description_') + (p.default ? `, by default ${t(p.default)}` : ''));
      }
    }
    if (ret) lines.push('', 'Returns', '-------', retType ? t(retType) : ph('_type_'), '    ' + ph('_description_'));
    if (body.yields) lines.push('', 'Yields', '------', yieldType ? t(yieldType) : ph('_type_'), '    ' + ph('_description_'));
    if (body.raises.length) {
      lines.push('', 'Raises', '------');
      for (const r of body.raises) lines.push(t(r), '    ' + ph('_description_'));
    }
  } else if (style === 'sphinx') {
    lines.push(summary);
    const fields = [];
    for (const p of params) {
      fields.push(`:param ${p.name}: ${ph('_description_')}${p.default ? `, defaults to ${t(p.default)}` : ''}`);
      if (p.type) fields.push(`:type ${p.name}: ${t(p.type)}${p.default ? ', optional' : ''}`);
    }
    for (const r of body.raises) fields.push(`:raises ${t(r)}: ${ph('_description_')}`);
    if (body.yields) fields.push(`:yield: ${ph('_description_')}`);
    if (ret) {
      fields.push(`:return: ${ph('_description_')}`);
      fields.push(`:rtype: ${retType ? t(retType) : ph('_type_')}`);
    }
    if (fields.length) lines.push('', ...fields);
  } else {
    // google
    lines.push(summary);
    if (params.length) {
      lines.push('', 'Args:');
      for (const p of params) {
        lines.push(`    ${paramLabel(p)}${p.type ? ` (${t(p.type)})` : ''}: ${ph('_description_')}${p.default ? `. Defaults to ${t(p.default)}.` : ''}`);
      }
    }
    if (ret) lines.push('', 'Returns:', `    ${retType ? t(retType) + ': ' : ''}${ph('_description_')}`);
    if (body.yields) lines.push('', 'Yields:', `    ${yieldType ? t(yieldType) + ': ' : ''}${ph('_description_')}`);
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

module.exports = { build, indent };
