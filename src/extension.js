// Docquill: Python docstrings in Google, NumPy or Sphinx style.
// Free: instant template docstrings (no AI, no network). Pro: AI fill with your own key or local Ollama,
// fill a whole file, and a workspace report of missing docstrings.
'use strict';

const vscode = require('vscode');
const parse = require('./parse');
const format = require('./format');
const ai = require('./ai');
const { makeLicense, isConfigured } = require('./license');
const { BUY_URL, PRICE_LABEL } = require('./config');

const t = (msg, ...args) => vscode.l10n.t(msg, ...args);
const SECRET = 'docquill.anthropicKey';

function cfg() {
  const c = vscode.workspace.getConfiguration('docquill');
  return {
    style: c.get('style', 'google'),
    quote: c.get('quoteStyle', '"""'),
    onQuotes: c.get('generateOnTripleQuotes', true),
    provider: c.get('ai.provider', 'anthropic'),
    model: c.get('ai.anthropicModel', 'claude-opus-5-5'),
    ollamaUrl: c.get('ai.ollamaUrl', 'http://localhost:11434'),
    ollamaModel: c.get('ai.ollamaModel', 'llama3.1'),
  };
}

function linesOf(doc) {
  return doc.getText().split(/\r?\n/);
}

function pythonEditor() {
  const ed = vscode.window.activeTextEditor;
  if (!ed || ed.document.languageId !== 'python') {
    vscode.window.showInformationMessage(t('Open a Python file and put the cursor on a function.'));
    return null;
  }
  return ed;
}

function locate(ed) {
  const lines = linesOf(ed.document);
  const sig = parse.findSignature(lines, ed.selection.active.line);
  if (!sig) {
    vscode.window.showInformationMessage(t('Put the cursor on a def or class line (or the line right below it).'));
    return null;
  }
  return { lines, sig };
}

// Range of an existing docstring right below the signature, or null.
function existingDocRange(doc, lines, sig) {
  for (let i = sig.endLine + 1; i < lines.length; i++) {
    const tx = lines[i].trim();
    if (!tx) continue;
    const m = /^[rRuUbB]?("""|''')/.exec(tx);
    if (!m) return null;
    const q = m[1];
    const after = tx.slice(tx.indexOf(q) + 3);
    if (after.includes(q)) return new vscode.Range(i, 0, i, lines[i].length);
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].includes(q)) return new vscode.Range(i, 0, j, lines[j].length);
    }
    return null;
  }
  return null;
}

function insertPoint(doc, sig) {
  const next = sig.endLine + 1;
  if (next < doc.lineCount) return { pos: new vscode.Position(next, 0), prefix: '', suffix: '\n' };
  return { pos: doc.lineAt(sig.endLine).range.end, prefix: '\n', suffix: '' };
}

// ---------- free: template ----------
async function generateTemplate() {
  const ed = pythonEditor();
  if (!ed) return;
  const found = locate(ed);
  if (!found) return;
  const { lines, sig } = found;
  if (parse.hasDocstring(lines, sig)) {
    vscode.window.showInformationMessage(t('This function already has a docstring.'));
    return;
  }
  const c = cfg();
  const body = sig.kind === 'def' ? parse.analyzeBody(lines, sig) : { raises: [], yields: false, returnsValue: false };
  const ind = parse.bodyIndent(lines, sig, unitOf(ed));
  const doc = format.build(sig, body, { style: c.style, snippet: true, quote: c.quote });
  const { pos, prefix, suffix } = insertPoint(ed.document, sig);
  const text = prefix + format.indent(doc, ind) + suffix;
  await ed.insertSnippet(new vscode.SnippetString(text), pos, { undoStopBefore: true, undoStopAfter: true, keepWhitespace: true });
}

function unitOf(ed) {
  const o = ed.options;
  return o.insertSpaces === false ? '\t' : ' '.repeat(Number(o.tabSize) || 4);
}

// Typing """ under a def offers "Generate docstring".
const completionProvider = {
  provideCompletionItems(doc, position) {
    const c = cfg();
    if (!c.onQuotes) return undefined;
    const lineText = doc.lineAt(position.line).text;
    const m = /^(\s*)([rRuUbB]?)("""|''')("""|''')?\s*$/.exec(lineText);
    if (!m) return undefined;
    const lines = linesOf(doc);
    const sig = parse.findSignature(lines, position.line);
    if (!sig || sig.endLine >= position.line) return undefined;
    for (let i = sig.endLine + 1; i < position.line; i++) if (lines[i].trim()) return undefined;
    const body = sig.kind === 'def' ? parse.analyzeBody(lines, { ...sig }) : { raises: [], yields: false, returnsValue: false };
    const built = format.build(sig, body, { style: c.style, snippet: true, quote: m[3] });
    const item = new vscode.CompletionItem(t('Generate docstring (Docquill)'), vscode.CompletionItemKind.Snippet);
    // Indent ourselves (keepWhitespace) so blank lines stay empty instead of getting trailing spaces.
    item.insertText = new vscode.SnippetString(m[2] + built.map((l, i) => (i === 0 || !l ? l : m[1] + l)).join('\n'));
    item.keepWhitespace = true;
    item.range = new vscode.Range(position.line, m[1].length, position.line, lineText.length);
    item.filterText = m[2] + m[3];
    item.sortText = '0';
    item.detail = c.style;
    return [item];
  },
};

// ---------- Pro gate ----------
async function requirePro(license) {
  if (await license.isPro()) return true;
  const buy = t('Get Pro ({0}, one-time)', PRICE_LABEL);
  const enter = t('Enter license key');
  const pick = await vscode.window.showInformationMessage(
    t('This is a Docquill Pro feature: AI docstrings with your own key or a local model, fill a whole file, and a workspace report.'),
    ...(isConfigured() ? [buy] : []),
    enter,
  );
  if (pick === buy) vscode.env.openExternal(vscode.Uri.parse(BUY_URL));
  if (pick === enter) await vscode.commands.executeCommand('docquill.enterLicense');
  return license.isPro();
}

// ---------- Pro: AI ----------
async function aiDocstring(context, lines, sig, style) {
  const c = cfg();
  const range = parse.bodyRange(lines, sig);
  const source = lines.slice(sig.startLine, Math.max(range.end, sig.endLine) + 1).join('\n');
  const body = sig.kind === 'def' ? parse.analyzeBody(lines, sig) : { raises: [], yields: false, returnsValue: false };
  const skeleton = format.build(sig, body, { style, snippet: false, quote: c.quote }).join('\n');
  if (c.provider === 'ollama') {
    return ai.viaOllama({ url: c.ollamaUrl, model: c.ollamaModel, source, style, skeleton });
  }
  let apiKey = await context.secrets.get(SECRET);
  if (!apiKey) {
    await vscode.commands.executeCommand('docquill.setApiKey');
    apiKey = await context.secrets.get(SECRET);
    if (!apiKey) return null;
  }
  return ai.viaAnthropic({ apiKey, model: c.model, source, style, skeleton });
}

async function replaceOrInsert(ed, lines, sig, docText, ind) {
  const existing = existingDocRange(ed.document, lines, sig);
  const normalized = normalizeIndent(docText, ind);
  await ed.edit((e) => {
    if (existing) e.replace(existing, normalized);
    else {
      const { pos, prefix, suffix } = insertPoint(ed.document, sig);
      e.insert(pos, prefix + normalized + suffix);
    }
  });
}

// Re-indent a model's docstring to the body indentation, keeping its relative indents.
function normalizeIndent(docText, ind) {
  const raw = docText.replace(/\r/g, '').split('\n');
  const rest = raw.slice(1).filter((l) => l.trim());
  const minInd = rest.length ? Math.min(...rest.map((l) => /^\s*/.exec(l)[0].length)) : 0;
  return raw.map((l, i) => (i === 0 ? ind + l.trim() : l.trim() ? ind + l.slice(minInd) : '')).join('\n');
}

function aiError(err) {
  const status = err?.status;
  if (status === 401) return t('Your Anthropic API key was rejected. Run "Docquill: Set Anthropic API Key" again.');
  if (status === 429) return t('Rate limited by the AI provider. Try again in a moment.');
  if (err?.code === 'ollama' || /ECONNREFUSED/.test(String(err?.cause || err))) return t('Could not reach Ollama. Is it running?');
  if (err?.code === 'refusal') return t('The model declined this request.');
  return t('AI request failed: {0}', String(err?.message || err));
}

async function generateAI(context, license) {
  const ed = pythonEditor();
  if (!ed || !(await requirePro(license))) return;
  const found = locate(ed);
  if (!found) return;
  const { lines, sig } = found;
  const c = cfg();
  try {
    const doc = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: t('Docquill: writing docstring for {0}…', sig.name) },
      () => aiDocstring(context, lines, sig, c.style),
    );
    if (!doc) { vscode.window.showWarningMessage(t('The AI did not return a docstring. Try again.')); return; }
    await replaceOrInsert(ed, lines, sig, doc, parse.bodyIndent(lines, sig, unitOf(ed)));
  } catch (err) {
    vscode.window.showErrorMessage(aiError(err));
  }
}

// ---------- Pro: whole file ----------
async function fillFile(context, license) {
  const ed = pythonEditor();
  if (!ed || !(await requirePro(license))) return;
  const missing = parse.listMissing(linesOf(ed.document));
  if (!missing.length) { vscode.window.showInformationMessage(t('Every function in this file already has a docstring.')); return; }
  const tpl = t('Templates ({0} functions, instant)', missing.length);
  const withAi = t('AI ({0} functions, sends each to your provider)', missing.length);
  const pick = await vscode.window.showQuickPick([tpl, withAi], { placeHolder: t('Fill missing docstrings in this file') });
  if (!pick) return;
  const c = cfg();
  if (pick === tpl) {
    const lines = linesOf(ed.document);
    await ed.edit((e) => {
      for (const sig of missing) {
        const body = sig.kind === 'def' ? parse.analyzeBody(lines, sig) : { raises: [], yields: false, returnsValue: false };
        const doc = format.build(sig, body, { style: c.style, snippet: false, quote: c.quote });
        const { pos, prefix, suffix } = insertPoint(ed.document, sig);
        e.insert(pos, prefix + format.indent(doc, parse.bodyIndent(lines, sig, unitOf(ed))) + suffix);
      }
    });
    return;
  }
  let done = 0, failed = 0;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Docquill', cancellable: true }, async (progress, token) => {
    // Bottom-up so earlier line numbers stay valid.
    for (const s of [...missing].reverse()) {
      if (token.isCancellationRequested) break;
      progress.report({ message: `${s.name} (${done + failed + 1}/${missing.length})` });
      const lines = linesOf(ed.document);
      const sig = parse.findSignature(lines, s.startLine);
      if (!sig || parse.hasDocstring(lines, sig)) continue;
      try {
        const doc = await aiDocstring(context, lines, sig, c.style);
        if (!doc) { failed++; continue; }
        await replaceOrInsert(ed, lines, sig, doc, parse.bodyIndent(lines, sig, unitOf(ed)));
        done++;
      } catch (err) {
        failed++;
        if (err?.status === 401) { vscode.window.showErrorMessage(aiError(err)); break; }
      }
    }
  });
  vscode.window.showInformationMessage(t('Docquill: {0} docstrings written, {1} failed.', done, failed));
}

// ---------- report (count free, list Pro) ----------
async function report(license) {
  const files = await vscode.workspace.findFiles('**/*.py', '{**/node_modules/**,**/.venv/**,**/venv/**,**/site-packages/**,**/.git/**,**/__pycache__/**}', 5000);
  const rows = [];
  for (const uri of files) {
    const bytes = await vscode.workspace.fs.readFile(uri);
    const lines = Buffer.from(bytes).toString('utf8').split(/\r?\n/);
    for (const sig of parse.listMissing(lines)) rows.push({ uri, line: sig.startLine, name: sig.name });
  }
  const pro = await license.isPro();
  const out = vscode.window.createOutputChannel('Docquill');
  out.clear();
  out.appendLine(t('{0} functions/classes without docstrings in {1} Python files.', rows.length, files.length));
  if (pro) {
    for (const r of rows) out.appendLine(`${vscode.workspace.asRelativePath(r.uri)}:${r.line + 1}  ${r.name}`);
  } else if (rows.length) {
    out.appendLine(t('Docquill Pro lists every location and can fill them with templates or AI.'));
  }
  out.show(true);
}

// ---------- activation ----------
function activate(context) {
  const license = makeLicense(context.globalState, { label: `VS Code (${process.platform})` });
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  reg('docquill.generate', generateTemplate);
  reg('docquill.generateAI', () => generateAI(context, license));
  reg('docquill.fillFile', () => fillFile(context, license));
  reg('docquill.report', () => report(license));
  reg('docquill.setApiKey', async () => {
    const key = await vscode.window.showInputBox({ prompt: t('Anthropic API key (stored in VS Code secret storage on this machine)'), password: true, ignoreFocusOut: true });
    if (key) { await context.secrets.store(SECRET, key.trim()); vscode.window.showInformationMessage(t('API key saved.')); }
  });
  reg('docquill.clearApiKey', async () => { await context.secrets.delete(SECRET); vscode.window.showInformationMessage(t('API key removed.')); });
  reg('docquill.enterLicense', async () => {
    const key = await vscode.window.showInputBox({ prompt: t('Docquill Pro license key'), ignoreFocusOut: true });
    if (!key) return;
    try {
      await license.activate(key);
      vscode.window.showInformationMessage(t('Docquill Pro is active. Thank you!'));
    } catch (err) {
      const msg = { invalid: t('That key was not found. Check for typos.'), network: t('Could not reach the license server. Try again.'), limit: t('This key is already active on too many machines. Remove it from one first.'), revoked: t('This key is no longer valid.'), wrong_product: t('This key is for a different product.') }[err.code] || t('Something went wrong. Try again later.');
      vscode.window.showErrorMessage(msg);
    }
  });
  reg('docquill.removeLicense', async () => { await license.deactivate(); vscode.window.showInformationMessage(t('License key removed from this machine.')); });
  reg('docquill.buyPro', () => vscode.env.openExternal(vscode.Uri.parse(BUY_URL)));

  context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'python' }, completionProvider, '"', "'"));
  // Exposed for the integration tests.
  return { _test: { license, state: context.globalState } };
}

function deactivate() {}

module.exports = { activate, deactivate, normalizeIndent };
