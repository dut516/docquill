// Pro: fill a docstring with AI, using the user's own Anthropic key or a local Ollama model.
// Only the selected function's source is sent, and only to the provider the user chose.
'use strict';

const STYLE_NAMES = { google: 'Google style', numpy: 'NumPy style', sphinx: 'Sphinx (reST) style' };

function prompt(source, style, skeleton) {
  return [
    `Write a Python docstring in ${STYLE_NAMES[style] || STYLE_NAMES.google} for the function below.`,
    'Rules:',
    '- Describe only what the code actually does. Do not invent parameters, return values or exceptions.',
    '- Keep every section and parameter of the skeleton, in the same order; replace the placeholders (_summary_, _description_, _type_).',
    '- First line: one short imperative sentence ending with a period.',
    '- Output ONLY the docstring including its triple quotes. No code fence, no extra text.',
    '',
    'Skeleton:',
    skeleton,
    '',
    'Function:',
    source,
  ].join('\n');
}

// Strip code fences or surrounding chatter; keep the first triple-quoted block.
function extractDocstring(text) {
  const t = String(text || '').replace(/^```[a-z]*\n?|```\s*$/gim, '').trim();
  const m = /("""|''')[\s\S]*?\1/.exec(t);
  return m ? m[0] : null;
}

async function viaAnthropic({ apiKey, model, source, style, skeleton, sdk }) {
  const Anthropic = sdk || require('@anthropic-ai/sdk').default || require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey });
  const res = await client.beta.messages.create({
    model,
    max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: prompt(source, style, skeleton) }],
  });
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('The model declined this request.'), { code: 'refusal' });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return extractDocstring(text);
}

async function viaOllama({ url, model, source, style, skeleton, fetchImpl }) {
  const f = fetchImpl || fetch;
  const res = await f(`${url.replace(/\/$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content: prompt(source, style, skeleton) }] }),
  });
  if (!res.ok) throw Object.assign(new Error(`Ollama returned HTTP ${res.status}`), { code: 'ollama' });
  const data = await res.json();
  return extractDocstring(data?.message?.content);
}

module.exports = { prompt, extractDocstring, viaAnthropic, viaOllama };
