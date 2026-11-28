// Keep an existing docstring in step with the signature (Google, NumPy, Sphinx).
// Rule: text a person wrote is never deleted or rewritten. Only structure changes:
// new parameters get a placeholder entry, renamed parameters keep their description,
// entries are ordered like the signature, and type hints can refresh the type part.
// Entries for parameters that no longer exist are kept unless removeStale is true.
'use strict';

const { paramEntry, sectionHeader, paramLabel } = require('./format');

const RE_OPEN = /^(\s*)([rRuUbB]?)("""|''')/;
const indLen = (l) => (/^\s*/.exec(l) || [''])[0].length;
// Python identifiers may be Unicode (e.g. Korean names).
const NAME = '[\\p{L}_][\\p{L}\\p{N}_]*';
const NAME_END = '(?![\\p{L}\\p{N}_])';
const RE_GOOGLE_ENTRY = new RegExp(`^\\s*(\\*{0,2})(${NAME})\\s*(?:\\(([^)]*)\\))?\\s*:`, 'u');
const RE_NUMPY_ENTRY = new RegExp(`^(\\*{0,2})(${NAME})\\s*(?::\\s*(.*))?$`, 'u');

// ---------- docstring block ----------
function readBlock(lines, sig) {
  for (let i = sig.endLine + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const m = RE_OPEN.exec(lines[i]);
    if (!m) return null;
    const q = m[3];
    const indent = m[1];
    const startCol = m[1].length + m[2].length + 3;
    const first = lines[i].slice(startCol);
    const close = first.indexOf(q);
    if (close >= 0) {
      return { start: i, end: i, indent, prefix: m[2] + q, quote: q, content: [first.slice(0, close)], tail: first.slice(close + 3) };
    }
    const content = [first];
    for (let j = i + 1; j < lines.length; j++) {
      const k = lines[j].indexOf(q);
      const part = k >= 0 ? lines[j].slice(0, k) : lines[j];
      content.push(!part.trim() ? '' : part.startsWith(indent) ? part.slice(indent.length) : part.trimStart());
      if (k >= 0) return { start: i, end: j, indent, prefix: m[2] + q, quote: q, content, tail: lines[j].slice(k + 3) };
    }
    return null;
  }
  return null;
}

function renderBlock(b, content) {
  if (content.length === 1) return [b.indent + b.prefix + content[0] + b.quote + b.tail];
  const out = [b.indent + b.prefix + content[0]];
  for (let i = 1; i < content.length - 1; i++) out.push(content[i] ? b.indent + content[i] : '');
  const last = content[content.length - 1];
  out.push(b.indent + last + b.quote + b.tail);
  return out;
}

// ---------- style ----------
function detectStyle(content, fallback) {
  if (content.some((l) => /^\s*:(param|type|ivar|vartype|returns?|rtype|raises?)\b/.test(l))) return 'sphinx';
  for (let i = 0; i + 1 < content.length; i++) {
    if (content[i].trim() && /^\s*-{3,}\s*$/.test(content[i + 1])) return 'numpy';
  }
  if (content.some((l) => /^(Args|Arguments|Parameters|Params|Attributes|Returns|Raises|Yields):\s*$/.test(l))) return 'google';
  return fallback;
}

// ---------- section finders: return { start, end, entries } where entries = [{ name, type, lines }] ----------
function googleSection(content, attributes) {
  const re = attributes ? /^Attributes:\s*$/ : /^(Args|Arguments|Parameters|Params):\s*$/;
  const h = content.findIndex((l) => re.test(l));
  if (h < 0) return null;
  const entries = [];
  let cur = null, entryInd = null, i = h + 1;
  for (; i < content.length; i++) {
    const l = content[i];
    if (!l.trim()) {
      let k = i;
      while (k < content.length && !content[k].trim()) k++;
      if (k >= content.length || indLen(content[k]) === 0) break;
      if (cur) cur.lines.push(l);
      continue;
    }
    const ind = indLen(l);
    if (ind === 0) break;
    if (entryInd === null) entryInd = ind;
    const m = ind === entryInd ? RE_GOOGLE_ENTRY.exec(l) : null;
    if (m) { cur = { name: m[2], type: m[3] || null, lines: [l] }; entries.push(cur); }
    else if (cur) cur.lines.push(l);
    else { cur = { name: null, lines: [l] }; entries.push(cur); }
  }
  return { header: h, start: h + 1, end: i, entries, unit: entryInd ? ' '.repeat(entryInd) : '    ' };
}

function numpyHeaderAt(content, i) {
  return i + 1 < content.length && content[i].trim() && indLen(content[i]) === 0 && /^\s*-{3,}\s*$/.test(content[i + 1]);
}

function numpySection(content, attributes) {
  const name = attributes ? 'Attributes' : 'Parameters';
  let h = -1;
  for (let i = 0; i + 1 < content.length; i++) if (content[i].trim() === name && numpyHeaderAt(content, i)) { h = i; break; }
  if (h < 0) return null;
  const entries = [];
  let cur = null, i = h + 2;
  for (; i < content.length; i++) {
    const l = content[i];
    if (numpyHeaderAt(content, i)) break;
    if (!l.trim()) {
      let k = i;
      while (k < content.length && !content[k].trim()) k++;
      if (k >= content.length || numpyHeaderAt(content, k)) break;
      if (cur) cur.lines.push(l);
      continue;
    }
    if (indLen(l) === 0) {
      const m = RE_NUMPY_ENTRY.exec(l);
      cur = m ? { name: m[2], type: m[3] ? m[3].replace(/,?\s*optional\s*$/, '').trim() || null : null, lines: [l] } : { name: null, lines: [l] };
      entries.push(cur);
    } else if (cur) cur.lines.push(l);
    else { cur = { name: null, lines: [l] }; entries.push(cur); }
  }
  return { header: h, start: h + 2, end: i, entries };
}

function sphinxFields(content, attributes) {
  const K = attributes ? 'ivar' : 'param';
  const T = attributes ? 'vartype' : 'type';
  const reParam = new RegExp(`^:${K}\\s+(?:[^:\\s]+\\s+)?(\\*{0,2})(${NAME})\\s*:`, 'u');
  const reType = new RegExp(`^:${T}\\s+(\\*{0,2})(${NAME})\\s*:\\s*(.*)$`, 'u');
  let first = -1, last = -1;
  const byName = new Map();
  const others = [];
  const order = [];
  for (let i = 0; i < content.length; i++) {
    const l = content[i];
    const pm = reParam.exec(l), tm = reType.exec(l);
    if (!pm && !tm) continue;
    if (first < 0) first = i;
    // block = this line + deeper-indented continuation lines
    let j = i + 1;
    while (j < content.length && content[j].trim() && indLen(content[j]) > 0) j++;
    const block = content.slice(i, j);
    const name = (pm || tm)[2];
    if (!byName.has(name)) { byName.set(name, { name, param: null, type: null, typeText: null }); order.push(name); }
    const e = byName.get(name);
    if (pm) e.param = block; else { e.type = block; e.typeText = tm[3].replace(/,?\s*optional\s*$/, '').trim(); }
    last = j - 1;
    i = j - 1;
  }
  if (first < 0) return null;
  // Non-param field lines that sit inside the span are kept after the parameters.
  for (let i = first; i <= last; i++) {
    const l = content[i];
    if (reParam.test(l) || reType.test(l)) { while (i + 1 <= last && content[i + 1].trim() && indLen(content[i + 1]) > 0) i++; continue; }
    others.push(l);
  }
  return { start: first, end: last + 1, entries: order.map((n) => byName.get(n)), others, K, T };
}

// ---------- matching ----------
function matchNames(oldNames, newNames) {
  let removed = oldNames.filter((n) => !newNames.includes(n));
  let added = newNames.filter((n) => !oldNames.includes(n));
  // A removed name and an added name in the same position are treated as a rename.
  const renamed = [];
  for (const r of removed.slice()) {
    const cand = newNames[oldNames.indexOf(r)];
    if (cand && added.includes(cand)) {
      renamed.push([r, cand]);
      removed = removed.filter((x) => x !== r);
      added = added.filter((x) => x !== cand);
    }
  }
  return { removed, added, renamed };
}

function insertPos(content) {
  // Before the first field/section after the summary, else after the summary paragraph.
  let s = content.findIndex((l) => l.trim());
  if (s < 0) return { at: content.length, blank: false };
  let i = s;
  while (i < content.length && content[i].trim()) i++;
  return { at: i, blank: true };
}

// ---------- main ----------
// Returns null if there is no docstring. Otherwise { changed, start, end, lines, style, added, renamed, removed, typeUpdates, hadSection }.
function syncDocstring(lines, sig, { style = 'google', omitTypes = false, removeStale = false } = {}) {
  const b = readBlock(lines, sig);
  if (!b) return null;
  const content = b.content.slice();
  const st = detectStyle(content.slice(1), style);
  const attributes = sig.paramSection === 'Attributes';
  const params = sig.params || [];
  const newNames = params.map((p) => p.name);
  const opts = { omitTypes, attributes };
  let result = { added: [], renamed: [], removed: [], typeUpdates: 0, hadSection: false };
  let replacement = null, range = null;

  if (st === 'sphinx') {
    const sec = sphinxFields(content, attributes);
    const oldNames = sec ? sec.entries.filter((e) => e.param).map((e) => e.name) : [];
    const mt = matchNames(oldNames, newNames);
    result = { ...result, ...mt, hadSection: !!sec };
    const out = [];
    const used = new Set();
    for (const p of params) {
      const src = mt.renamed.find(([, n]) => n === p.name);
      const oldName = src ? src[0] : p.name;
      const e = sec && sec.entries.find((x) => x.name === oldName);
      const fresh = paramEntry(p, 'sphinx', opts);
      if (e && e.param) {
        used.add(oldName);
        out.push(...e.param.map((l, i) => (i === 0 && src ? l.replace(new RegExp(`(^:${sec.K}\\s+(?:[^:\\s]+\\s+)?\\**)${oldName}(\\s*:)`), `$1${p.name}$2`) : l)));
        if (e.type) {
          let tl = e.type.map((l, i) => (i === 0 && src ? l.replace(new RegExp(`(^:${sec.T}\\s+\\**)${oldName}(\\s*:)`), `$1${p.name}$2`) : l));
          if (!omitTypes && p.type && e.typeText !== p.type) { tl = [`:${sec.T} ${p.name}: ${p.type}${p.default ? ', optional' : ''}`]; result.typeUpdates++; }
          out.push(...tl);
        } else if (!omitTypes && p.type && fresh[1]) out.push(fresh[1]);
      } else out.push(...fresh);
    }
    if (sec) {
      for (const e of sec.entries) {
        if (used.has(e.name) || newNames.includes(e.name)) continue;
        if (!removeStale) { if (e.param) out.push(...e.param); if (e.type) out.push(...e.type); }
      }
      out.push(...sec.others);
      replacement = out;
      range = [sec.start, sec.end];
    } else if (params.length) {
      const firstField = content.findIndex((l, i) => i > 0 && /^:\w/.test(l));
      if (firstField > 0) { replacement = out; range = [firstField, firstField]; }
      else { const pos = insertPos(content); replacement = ['', ...out]; range = [pos.at, pos.at]; }
    }
  } else {
    const sec = st === 'numpy' ? numpySection(content, attributes) : googleSection(content, attributes);
    const oldNames = sec ? sec.entries.filter((e) => e.name).map((e) => e.name) : [];
    const mt = matchNames(oldNames, newNames);
    result = { ...result, ...mt, hadSection: !!sec };
    const out = [];
    const used = new Set();
    for (const p of params) {
      const src = mt.renamed.find(([, n]) => n === p.name);
      const oldName = src ? src[0] : p.name;
      const e = sec && sec.entries.find((x) => x.name === oldName);
      if (e) {
        used.add(oldName);
        let block = e.lines.slice();
        if (src) block[0] = block[0].replace(new RegExp(`^(\\s*\\**)${oldName}${NAME_END}`, 'u'), `$1${p.name}`);
        if (!omitTypes && p.type && e.type && e.type !== p.type) {
          block[0] = st === 'numpy'
            ? block[0].replace(/:\s*.*$/, `: ${p.type}${p.default ? ', optional' : ''}`)
            : block[0].replace(/\(([^)]*)\)/, `(${p.type})`);
          result.typeUpdates++;
        }
        if (st === 'numpy' && src) block[0] = block[0].replace(/^(\s*)\**/, `$1${p.kind === 'args' ? '*' : p.kind === 'kwargs' ? '**' : ''}`);
        out.push(...block);
      } else {
        const fresh = paramEntry(p, st, opts);
        out.push(...(st === 'google' && sec ? fresh.map((l) => l.replace(/^ {4}/, sec.unit)) : fresh));
      }
    }
    if (sec) {
      for (const e of sec.entries) {
        if (e.name && used.has(e.name)) continue;
        if (e.name && !removeStale) out.push(...e.lines);
        if (!e.name) out.push(...e.lines);
      }
      replacement = out;
      range = [sec.start, sec.end];
    } else if (params.length) {
      const pos = insertPos(content);
      replacement = ['', ...sectionHeader(st, attributes), ...out];
      range = [pos.at, pos.at];
    }
  }

  if (!replacement) return { ...result, changed: false, start: b.start, end: b.end, lines: lines.slice(b.start, b.end + 1), style: st };
  const next = [...content.slice(0, range[0]), ...replacement, ...content.slice(range[1])];
  if (next.length > 1 && next[next.length - 1] !== '' && content.length === 1) next.push('');
  const rendered = renderBlock(b, next);
  const before = lines.slice(b.start, b.end + 1);
  const changed = rendered.join('\n') !== before.join('\n');
  return { ...result, changed, start: b.start, end: b.end, lines: rendered, style: st };
}

// A docstring is "stale" when it documents parameters but the list no longer matches the signature.
function isStale(lines, sig, opts) {
  const r = syncDocstring(lines, sig, { ...opts, removeStale: false });
  return !!(r && r.hadSection && (r.added.length || r.removed.length || r.renamed.length));
}

module.exports = { syncDocstring, isStale, readBlock, detectStyle, matchNames };
