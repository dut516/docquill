'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const parse = require('../src/parse');
const format = require('../src/format');
const ai = require('../src/ai');
const { licenseActive } = require('../src/license');

const src = (s) => s.replace(/^\n/, '').split('\n');

test('parses a simple def with types, defaults and return', () => {
  const lines = src(`
def add(a: int, b: int = 2) -> int:
    return a + b
`);
  const sig = parse.findSignature(lines, 0);
  assert.equal(sig.name, 'add');
  assert.deepEqual(sig.params.map((p) => [p.name, p.type, p.default]), [['a', 'int', null], ['b', 'int', '2']]);
  assert.equal(sig.returns, 'int');
});

test('multi-line signature, self skipped, *args/**kwargs, keyword-only marker, nested brackets', () => {
  const lines = src(`
class Repo:
    async def fetch(
        self,
        url: str,
        headers: dict[str, str] = {"a": "b,c"},  # comment, with comma
        *args,
        timeout: float = 1.5,
        **kwargs,
    ) -> list[int]:
        pass
`);
  const sig = parse.findSignature(lines, 2);
  assert.equal(sig.isAsync, true);
  assert.equal(sig.endLine, 8);
  assert.deepEqual(sig.params.map((p) => p.name), ['url', 'headers', 'args', 'timeout', 'kwargs']);
  assert.equal(sig.params[1].type, 'dict[str, str]');
  assert.equal(sig.params[1].default, '{"a": "b,c"}');
  assert.equal(sig.params[2].kind, 'args');
  assert.equal(sig.params[4].kind, 'kwargs');
  assert.equal(sig.returns, 'list[int]');
  // cursor on the line right below the signature also finds it
  assert.equal(parse.findSignature(lines, 9).name, 'fetch');
});

test('body analysis finds raises, yields and value returns but skips nested defs', () => {
  const lines = src(`
def gen(n):
    if n < 0:
        raise ValueError("neg")
    def inner():
        raise KeyError()
    for i in range(n):
        yield i
`);
  const sig = parse.findSignature(lines, 0);
  const body = parse.analyzeBody(lines, sig);
  assert.deepEqual(body.raises, ['ValueError']);
  assert.equal(body.yields, true);
});

test('google style', () => {
  const lines = src(`
def load(path: str, strict: bool = False) -> dict:
    if not path:
        raise FileNotFoundError(path)
    return {}
`);
  const sig = parse.findSignature(lines, 0);
  const out = format.build(sig, parse.analyzeBody(lines, sig), { style: 'google' }).join('\n');
  assert.equal(out, [
    '"""_summary_',
    '',
    'Args:',
    '    path (str): _description_',
    '    strict (bool): _description_. Defaults to False.',
    '',
    'Returns:',
    '    dict: _description_',
    '',
    'Raises:',
    '    FileNotFoundError: _description_',
    '"""',
  ].join('\n'));
});

test('numpy and sphinx styles', () => {
  const lines = src(`
def scale(x: float, k=2):
    return x * k
`);
  const sig = parse.findSignature(lines, 0);
  const body = parse.analyzeBody(lines, sig);
  const np = format.build(sig, body, { style: 'numpy' }).join('\n');
  assert.match(np, /Parameters\n----------\nx : float\n    _description_\nk : optional\n    _description_, by default 2/);
  assert.match(np, /Returns\n-------\n_type_\n    _description_/);
  const sp = format.build(sig, body, { style: 'sphinx' }).join('\n');
  assert.match(sp, /:param x: _description_\n:type x: float\n:param k: _description_, defaults to 2/);
  assert.match(sp, /:return: _description_\n:rtype: _type_/);
});

test('snippet mode numbers tab stops and escapes $ and }', () => {
  const lines = src(`
def f(a: Dict[str, int] = {}):
    pass
`);
  const sig = parse.findSignature(lines, 0);
  const out = format.build(sig, parse.analyzeBody(lines, sig), { style: 'google', snippet: true }).join('\n');
  assert.match(out, /^"""\$\{1:_summary_\}/);
  assert.match(out, /a \(Dict\[str, int\]\): \$\{2:_description_\}\. Defaults to \{\\\}\./);
});

test('one-line docstring when nothing to document; class summary', () => {
  const lines = src(`
class Thing:
    pass
`);
  const sig = parse.findSignature(lines, 0);
  assert.equal(sig.kind, 'class');
  assert.deepEqual(format.build(sig, { raises: [], yields: false, returnsValue: false }, {}), ['"""_summary_"""']);
});

test('hasDocstring and listMissing', () => {
  const lines = src(`
def a():
    """Doc."""
    return 1

def b(x):
    return x

class C:
    def __repr__(self):
        return ''
    def run(self):
        pass
`);
  const missing = parse.listMissing(lines).map((s) => s.name);
  assert.deepEqual(missing, ['b', 'C', 'run']);
});

test('extractDocstring strips fences and chatter', () => {
  assert.equal(ai.extractDocstring('Sure!\n```python\n"""Add two numbers.\n\nArgs:\n    a: x\n"""\n```'), '"""Add two numbers.\n\nArgs:\n    a: x\n"""');
  assert.equal(ai.extractDocstring('nothing here'), null);
});

test('license active window', () => {
  const now = Date.now();
  assert.equal(licenseActive({ status: 'granted', checkedAt: now }, now), true);
  assert.equal(licenseActive({ status: 'revoked', checkedAt: now }, now), false);
  assert.equal(licenseActive({ status: 'granted', checkedAt: now - 40 * 86_400_000 }, now), false);
});

test('Anthropic request shape (mocked SDK) and refusal handling', async () => {
  let seen = null;
  class Fake {
    constructor(opts) { this.opts = opts; const self = this; this.beta = { messages: { create: async (p) => { seen = { ...p, apiKey: self.opts.apiKey }; return Fake.reply; } } }; }
  }
  Fake.reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: '"""Do it."""' }] };
  const out = await ai.viaAnthropic({ apiKey: 'k', model: 'claude-opus-5-5', source: 'def f(): pass', style: 'google', skeleton: '"""_summary_"""', sdk: Fake });
  assert.equal(out, '"""Do it."""');
  assert.equal(seen.apiKey, 'k');
  assert.equal(seen.model, 'claude-opus-5-5');
  assert.deepEqual(seen.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(seen.fallbacks, 'default');
  assert.deepEqual(seen.output_config, { effort: 'low' });
  Fake.reply = { stop_reason: 'refusal', content: [] };
  await assert.rejects(ai.viaAnthropic({ apiKey: 'k', model: 'm', source: '', style: 'google', skeleton: '', sdk: Fake }), (e) => e.code === 'refusal');
});
