// Integration tests that run inside VS Code's extension host.
'use strict';
const assert = require('assert');
const http = require('http');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openPy(text) {
  const doc = await vscode.workspace.openTextDocument({ language: 'python', content: text });
  const ed = await vscode.window.showTextDocument(doc);
  return ed;
}

async function run() {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'docquill');
  const api = await ext.activate();
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(`ok   ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message}`); }
  };

  await check('command inserts google docstring with tab stops resolved to placeholders', async () => {
    const ed = await openPy('def load(path: str, strict: bool = False) -> dict:\n    return {}\n');
    ed.selection = new vscode.Selection(0, 4, 0, 4);
    await vscode.commands.executeCommand('docquill.generate');
    await sleep(300);
    await vscode.commands.executeCommand('leaveSnippet');
    const text = ed.document.getText();
    assert.ok(text.startsWith('def load(path: str, strict: bool = False) -> dict:\n    """_summary_\n\n    Args:\n        path (str): _description_\n        strict (bool): _description_. Defaults to False.\n'), text);
    assert.ok(text.includes('    Returns:\n        dict: _description_\n    """\n    return {}'), text);
  });

  await check('typing """ offers the completion item and it expands correctly', async () => {
    const ed = await openPy('class A:\n    def run(self, n: int):\n        """\n        return n\n');
    const pos = new vscode.Position(2, 11);
    const list = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', ed.document.uri, pos, '"');
    const item = list.items.find((i) => String(i.label.label || i.label).includes('Docquill'));
    assert.ok(item, 'completion item missing');
    // Accept it through the real suggest widget (so keepWhitespace is honored as for a user).
    ed.selection = new vscode.Selection(pos, pos);
    await vscode.commands.executeCommand('editor.action.triggerSuggest');
    await sleep(800);
    await vscode.commands.executeCommand('acceptSelectedSuggestion');
    await sleep(300);
    await vscode.commands.executeCommand('leaveSnippet');
    const text = ed.document.getText();
    assert.ok(text.includes('    def run(self, n: int):\n        """_summary_\n\n        Args:\n            n (int): _description_\n\n        Returns:\n            _description_\n        """\n        return n'), JSON.stringify(text));
  });

  await check('existing docstring is left alone', async () => {
    const ed = await openPy('def f():\n    """Done."""\n    return 1\n');
    ed.selection = new vscode.Selection(0, 0, 0, 0);
    const before = ed.document.getText();
    await vscode.commands.executeCommand('docquill.generate');
    await sleep(200);
    assert.equal(ed.document.getText(), before);
  });

  await check('Pro AI fill via a local Ollama-compatible server writes an indented docstring', async () => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const prompt = JSON.parse(body).messages[0].content;
        assert.ok(prompt.includes('def area(w: float, h: float) -> float:'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: { content: 'Here you go:\n```python\n"""Compute the area of a rectangle.\n\nArgs:\n    w (float): Width.\n    h (float): Height.\n\nReturns:\n    float: The area.\n"""\n```' } }));
      });
    }).listen(0);
    const port = server.address().port;
    const c = vscode.workspace.getConfiguration('docquill');
    await c.update('ai.provider', 'ollama', vscode.ConfigurationTarget.Global);
    await c.update('ai.ollamaUrl', `http://127.0.0.1:${port}`, vscode.ConfigurationTarget.Global);
    await api._test.state.update('docquill.license', { key: 'TEST', activationId: 'x', status: 'granted', checkedAt: Date.now() });
    const ed = await openPy('class Shape:\n    def area(w: float, h: float) -> float:\n        return w * h\n');
    ed.selection = new vscode.Selection(1, 8, 1, 8);
    await vscode.commands.executeCommand('docquill.generateAI');
    await sleep(500);
    server.close();
    const text = ed.document.getText();
    assert.ok(text.includes('    def area(w: float, h: float) -> float:\n        """Compute the area of a rectangle.\n\n        Args:\n            w (float): Width.\n            h (float): Height.\n\n        Returns:\n            float: The area.\n        """\n        return w * h'), text);
  });

  await check('Pro fill whole file with templates', async () => {
    const ed = await openPy('def a(x):\n    return x\n\ndef b():\n    pass\n');
    // choose the first quick pick option automatically
    const orig = vscode.window.showQuickPick;
    vscode.window.showQuickPick = async (items) => items[0];
    try { await vscode.commands.executeCommand('docquill.fillFile'); } finally { vscode.window.showQuickPick = orig; }
    await sleep(300);
    const text = ed.document.getText();
    assert.ok(text.includes('def a(x):\n    """_summary_\n\n    Args:\n        x (_type_)') || text.includes('def a(x):\n    """_summary_\n\n    Args:\n        x: _description_'), text);
    assert.ok(text.includes('def b():\n    """_summary_"""\n    pass'), text);
  });

  console.log('\n' + results.join('\n') + '\n');
  if (results.some((r) => r.startsWith('FAIL'))) throw new Error('some tests failed');
}

module.exports = { run };
