'use strict';
// 눈썰's 10 quality cases for docstring sync: human-written text must never be lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const parse = require('../src/parse');
const { syncDocstring, isStale } = require('../src/sync');

const L = (s) => s.replace(/^\n/, '').split('\n');
const run = (src, opts = {}, line = 0) => {
  const lines = L(src);
  const sig = parse.enrich(lines, parse.findSignature(lines, line));
  const r = syncDocstring(lines, sig, { style: 'google', ...opts });
  const out = [...lines.slice(0, r.start), ...r.lines, ...lines.slice(r.end + 1)].join('\n');
  return { r, out };
};

test('1. parameter added: existing descriptions untouched, new entry appended in order', () => {
  const { r, out } = run(`
def load(path: str, strict: bool = False, *, retries: int = 3):
    """Load a file.

    Args:
        path (str): Where the file lives.
            Can be relative to the project root.
        strict (bool): Fail on unknown keys. Defaults to False.

    Returns:
        dict: The data.
    """
    return {}
`);
  assert.deepEqual(r.added, ['retries']);
  assert.ok(out.includes('        path (str): Where the file lives.\n            Can be relative to the project root.\n        strict (bool): Fail on unknown keys. Defaults to False.\n        retries (int): _description_. Defaults to 3.\n\n    Returns:\n        dict: The data.'), out);
});

test('2. parameter renamed: description moves to the new name', () => {
  const { r, out } = run(`
def f(src, b):
    """Do f.

    Args:
        a: The input, never empty.
        b: Second.
    """
`);
  assert.deepEqual(r.renamed, [['a', 'src']]);
  assert.ok(out.includes('        src: The input, never empty.\n        b: Second.'), out);
});

test('3. parameter order changed: descriptions stay with their names', () => {
  const { out } = run(`
def f(b, a):
    """Do f.

    Args:
        a: Alpha text.
        b: Beta text.
    """
`);
  assert.ok(out.includes('        b: Beta text.\n        a: Alpha text.'), out);
});

test('4. parameter removed: entry kept unless removeStale; reported', () => {
  const src = `
def f(a):
    """Do f.

    Args:
        a: Alpha.
        gone: Was removed from the code.
    """
`;
  const kept = run(src);
  assert.deepEqual(kept.r.removed, ['gone']);
  assert.ok(kept.out.includes('gone: Was removed from the code.'));
  const dropped = run(src, { removeStale: true });
  assert.ok(!dropped.out.includes('gone:'), dropped.out);
  assert.ok(dropped.out.includes('        a: Alpha.'));
});

test('5. omitTypes: new entries skip hinted types; existing text untouched', () => {
  const { out } = run(`
def f(a: int, b: str):
    """Do f.

    Args:
        a: Alpha.
    """
`, { omitTypes: true });
  assert.ok(out.includes('        a: Alpha.\n        b: _description_'), out);
  const typed = run(`
def f(a: float):
    """Do f.

    Args:
        a (int): Alpha.
    """
`);
  assert.ok(typed.out.includes('        a (float): Alpha.'), 'type part refreshed from the hint');
  assert.equal(typed.r.typeUpdates, 1);
});

test('6. classes: __init__ args and @dataclass fields', () => {
  const plain = run(`
class Repo:
    """A repository.

    Args:
        url: Remote address.
    """

    def __init__(self, url: str, branch: str = "main"):
        self.url = url
`);
  assert.ok(plain.out.includes('        url: Remote address.\n        branch (str): _description_. Defaults to "main".'), plain.out);
  const dc = run(`
@dataclass
class Point:
    """A point."""

    x: float
    y: float = 0.0
    label: ClassVar[str] = "p"
`, {}, 1);
  assert.ok(dc.out.includes('    """A point.\n\n    Attributes:\n        x (float): _description_\n        y (float): _description_. Defaults to 0.0.\n    """'), dc.out);
});

test('7. multi-line descriptions, blank lines and markup survive byte for byte', () => {
  const src = `
def f(a, b):
    """Summary line.

    Longer text with *markup* and \`code\`.

    Args:
        a: First line.

            - bullet one
            - bullet two
        b: Kept.

    Note:
        Something important.
    """
`;
  const { r, out } = run(src);
  assert.equal(r.changed, false, 'nothing to change');
  assert.equal(out, L(src).join('\n'));
});

test('8. NumPy and Sphinx styles are detected and kept', () => {
  const np = run(`
def f(a, n=2):
    """Do f.

    Parameters
    ----------
    a : int
        Alpha text.

    Returns
    -------
    int
        Result.
    """
`);
  assert.equal(np.r.style, 'numpy');
  assert.ok(np.out.includes('    a : int\n        Alpha text.\n    n : optional\n        _description_, by default 2\n\n    Returns'), np.out);
  const sp = run(`
def f(src, k: int):
    """Do f.

    :param a: Alpha text.
    :type a: str
    :return: Result.
    """
`);
  assert.equal(sp.r.style, 'sphinx');
  assert.ok(sp.out.includes(':param src: Alpha text.\n    :type src: str\n    :param k: _description_\n    :type k: int\n    :return: Result.'), sp.out);
});

test('9. no docstring: returns null; one-line docstring grows into sections', () => {
  const lines = L(`
def f(a):
    return a
`);
  assert.equal(syncDocstring(lines, parse.findSignature(lines, 0), {}), null);
  const { out } = run(`
def f(a):
    """Return a."""
    return a
`);
  assert.ok(out.includes('    """Return a.\n\n    Args:\n        a: _description_\n    """\n    return a'), out);
});

test('10. idempotent; Korean and emoji text preserved; stale detection', () => {
  const src = `
def f(이름, b):
    """한글 설명 😀.

    Args:
        이름: 사용자의 이름입니다 😀.
    """
`;
  const first = run(src);
  const second = run(first.out.replace(/^/, '\n'));
  assert.equal(second.r.changed, false, 'second run changes nothing');
  assert.ok(first.out.includes('        이름: 사용자의 이름입니다 😀.'), first.out);
  const lines = L(src);
  assert.equal(isStale(lines, parse.findSignature(lines, 0), {}), true);
  const noSection = L(`
def f(a):
    """Only a summary."""
`);
  assert.equal(isStale(noSection, parse.findSignature(noSection, 0), {}), false, 'summary-only docstrings are not flagged');
});
