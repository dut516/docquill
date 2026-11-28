// Python signature/body parser. Pure functions over an array of lines (no VS Code API),
// so it can be unit-tested in plain Node.
'use strict';

const DEF_RE = /^(\s*)(async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;
const CLASS_RE = /^(\s*)class\s+([A-Za-z_]\w*)\s*[(:]/;

function indentOf(line) {
  return (/^\s*/.exec(line) || [''])[0];
}

// Remove a trailing comment that is not inside a string (good enough for signatures).
function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\') { i++; continue; }
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '#') return line.slice(0, i);
  }
  return line;
}

// Split on commas that are not nested inside brackets or strings.
function splitTopLevel(text, sep = ',') {
  const out = [];
  let depth = 0, q = null, cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      cur += c;
      if (c === '\\') { cur += text[++i] || ''; continue; }
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === sep && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function parseParam(raw) {
  let text = raw.trim();
  let kind = 'normal';
  if (text === '*' || text === '/') return null; // keyword-only / positional-only markers
  if (text.startsWith('**')) { kind = 'kwargs'; text = text.slice(2); } else if (text.startsWith('*')) { kind = 'args'; text = text.slice(1); }
  let def = null;
  const eq = splitTopLevel(text, '=');
  if (eq.length > 1) { text = eq[0]; def = eq.slice(1).join('=').trim(); }
  let type = null;
  const colon = text.indexOf(':');
  if (colon >= 0) { type = text.slice(colon + 1).trim() || null; text = text.slice(0, colon); }
  return { name: text.trim(), type, default: def, kind };
}

// Find the def/class whose signature contains or ends just above `cursorLine`.
// Returns { kind, name, indent, startLine, endLine, params, returns, isAsync } or null.
function findSignature(lines, cursorLine) {
  const from = Math.min(cursorLine, lines.length - 1);
  for (let start = from; start >= Math.max(0, from - 60); start--) {
    const line = lines[start];
    const d = DEF_RE.exec(line);
    const c = d ? null : CLASS_RE.exec(line);
    if (!d && !c) continue;
    // Collect signature text until parentheses balance and a ':' ends the line.
    let sig = '', end = start, depth = 0, done = false;
    for (let i = start; i < lines.length && i < start + 80; i++) {
      const part = stripComment(lines[i]);
      sig += (i > start ? ' ' : '') + part.trim();
      for (const ch of part) { if ('([{'.includes(ch)) depth++; if (')]}'.includes(ch)) depth--; }
      if (depth <= 0 && /:\s*$/.test(part)) { end = i; done = true; break; }
    }
    if (!done) return null;
    // Cursor must be on the signature or on the line(s) right after it.
    if (cursorLine > end + 1 && !isBlankRange(lines, end + 1, cursorLine)) return null;
    if (c) {
      return { kind: 'class', name: c[2], indent: c[1], startLine: start, endLine: end, params: [], returns: null, isAsync: false };
    }
    const open = sig.indexOf('(');
    let i = open + 1, dep = 1;
    for (; i < sig.length && dep > 0; i++) { if (sig[i] === '(') dep++; else if (sig[i] === ')') dep--; }
    const inner = sig.slice(open + 1, i - 1);
    const after = sig.slice(i);
    const ret = /->\s*(.+?)\s*:\s*$/.exec(after);
    let params = splitTopLevel(inner).map(parseParam).filter(Boolean);
    if (params.length && (params[0].name === 'self' || params[0].name === 'cls') && !params[0].type) params = params.slice(1);
    return { kind: 'def', name: d[3], indent: d[1], startLine: start, endLine: end, params, returns: ret ? ret[1].trim() : null, isAsync: !!d[2] };
  }
  return null;
}

function isBlankRange(lines, a, b) {
  for (let i = a; i < b && i < lines.length; i++) if (lines[i].trim()) return false;
  return true;
}

// Lines that belong to the body (indented deeper than the def).
function bodyRange(lines, sig) {
  const base = sig.indent.length;
  let last = sig.endLine;
  for (let i = sig.endLine + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (indentOf(l).length <= base) break;
    last = i;
  }
  return { start: sig.endLine + 1, end: last };
}

function bodyIndent(lines, sig, unit = '    ') {
  for (let i = sig.endLine + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const ind = indentOf(l);
    if (ind.length > sig.indent.length) return ind;
    break;
  }
  return sig.indent + unit;
}

function hasDocstring(lines, sig) {
  for (let i = sig.endLine + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    return /^[rRuUbB]?("""|''')/.test(t);
  }
  return false;
}

// Scan the body for raises, yields and value returns (nested defs are skipped).
function analyzeBody(lines, sig) {
  const { start, end } = bodyRange(lines, sig);
  const raises = [];
  let yields = false, returnsValue = false;
  let skipIndent = null;
  for (let i = start; i <= end && i < lines.length; i++) {
    const l = lines[i];
    const t = stripComment(l).trim();
    if (!t) continue;
    const ind = indentOf(l).length;
    if (skipIndent !== null) { if (ind > skipIndent) continue; skipIndent = null; }
    if (/^(async\s+)?def\s|^class\s/.test(t)) { skipIndent = ind; continue; }
    const r = /^raise\s+([A-Za-z_][\w.]*)/.exec(t);
    if (r && !raises.includes(r[1])) raises.push(r[1]);
    if (/^yield\b|=\s*yield\b/.test(t)) yields = true;
    if (/^return\s+(?!None\s*$)\S/.test(t)) returnsValue = true;
  }
  return { raises, yields, returnsValue };
}

// All functions/classes in a file that have no docstring (for batch fill and audit).
function listMissing(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!DEF_RE.test(lines[i]) && !CLASS_RE.test(lines[i])) continue;
    const sig = findSignature(lines, i);
    if (!sig || sig.startLine !== i) continue;
    if (sig.name.startsWith('__') && sig.name !== '__init__') continue;
    if (!hasDocstring(lines, sig)) out.push(sig);
    i = sig.endLine;
  }
  return out;
}

// For a class: @dataclass fields become "Attributes"; otherwise __init__ parameters become "Args".
function classInfo(lines, sig) {
  let dataclass = false;
  for (let k = sig.startLine - 1; k >= 0; k--) {
    const tx = lines[k].trim();
    if (!tx.startsWith('@')) break;
    if (/^@(?:\w+\.)*dataclass\b/.test(tx)) dataclass = true;
  }
  const ind = bodyIndent(lines, sig).length;
  const { end } = bodyRange(lines, sig);
  if (dataclass) {
    const params = [];
    let inDoc = null;
    for (let i = sig.endLine + 1; i <= end && i < lines.length; i++) {
      const l = lines[i];
      const tx = l.trim();
      if (inDoc) { if (tx.includes(inDoc)) inDoc = null; continue; }
      const q = /^[rRuUbB]?("""|''')/.exec(tx);
      if (q) { if (!tx.slice(tx.indexOf(q[1]) + 3).includes(q[1])) inDoc = q[1]; continue; }
      if (!tx || tx.startsWith('#') || indentOf(l).length !== ind) continue;
      const m = /^([A-Za-z_]\w*)\s*:\s*([^=#]+?)\s*(?:=\s*([^#]+?))?\s*(?:#.*)?$/.exec(tx);
      if (!m || /\bClassVar\b/.test(m[2])) continue;
      const def = m[3] && !/\bfield\s*\(/.test(m[3]) ? m[3].trim() : null;
      params.push({ name: m[1], type: m[2].trim(), default: def, kind: 'normal' });
    }
    return { params, paramSection: 'Attributes' };
  }
  for (let i = sig.endLine + 1; i <= end && i < lines.length; i++) {
    if (indentOf(lines[i]).length === ind && /^\s*(async\s+)?def\s+__init__\s*\(/.test(lines[i])) {
      const init = findSignature(lines, i);
      if (init) return { params: init.params, paramSection: 'Args' };
    }
  }
  return { params: [], paramSection: 'Args' };
}

// Signature ready for formatting/syncing: classes get their __init__ args or dataclass fields.
function enrich(lines, sig) {
  if (!sig || sig.kind !== 'class') return sig;
  return { ...sig, ...classInfo(lines, sig) };
}

module.exports = { findSignature, analyzeBody, hasDocstring, bodyIndent, bodyRange, listMissing, splitTopLevel, parseParam, classInfo, enrich };
