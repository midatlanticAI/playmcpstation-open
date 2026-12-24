// A free AI on this computer, through Ollama (ollama.com), when the person has it. It answers in the chat;
// nothing it is told leaves the computer. Models are fetched only when the person presses the button for one.
import os from 'node:os';

const AT = process.env.PLAYMCP_OLLAMA || 'http://127.0.0.1:11434';
// Two that hold a conversation about a game. The smaller one is for computers with little memory.
export const MODELS = [
  { id: 'qwen3:8b', name: 'qwen3 8b', gb: 5.2, needs: 12, says: 'the better of the two' },
  { id: 'qwen3:4b', name: 'qwen3 4b', gb: 2.5, needs: 6, says: 'smaller and quicker, and wrong more often' },
];
let getting = null; // { model, done, of, error }

const ask = (path, body, ms) => fetch(AT + path, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(ms) });

export async function status() {
  const memory = os.totalmem() / 2 ** 30;
  const best = MODELS.find((m) => memory >= m.needs)?.id || null;
  let here = null;
  try {
    here = (await (await ask('/api/tags', null, 1500)).json()).models.map((m) => m.name);
  } catch {}
  return { running: Boolean(here), memory: Math.round(memory), models: MODELS.map((m) => ({ ...m, here: Boolean(here?.includes(m.id)), best: m.id === best })), getting };
}

export async function get(id) {
  if (!MODELS.some((m) => m.id === id)) return { ok: false, error: 'That model is not on the list.' };
  if (getting && !getting.error) return { ok: false, error: 'One is on its way already.' };
  getting = { model: id, done: 0, of: 0, error: null };
  try {
    const r = await ask('/api/pull', { model: id }, 6 * 3600000);
    if (!r.ok) throw new Error(`Ollama answered ${r.status}.`);
    (async () => {
      const parts = new Map();
      let rest = '';
      const text = new TextDecoder();
      for await (const chunk of r.body) {
        const lines = (rest + text.decode(chunk, { stream: true })).split('\n');
        rest = lines.pop();
        for (const l of lines.filter(Boolean)) {
          const m = JSON.parse(l);
          if (m.error) throw new Error(m.error);
          if (m.digest) parts.set(m.digest, [m.completed || 0, m.total || 0]);
          getting.done = [...parts.values()].reduce((a, p) => a + p[0], 0);
          getting.of = [...parts.values()].reduce((a, p) => a + p[1], 0);
        }
      }
      getting = null;
    })().catch((e) => (getting = { model: id, done: 0, of: 0, error: String(e.message).slice(0, 200) }));
    return { ok: true };
  } catch (e) {
    getting = null;
    return { ok: false, error: `Ollama did not start the download: ${e.message}` };
  }
}

export async function chat(rules, turns) {
  const s = await status();
  if (!s.running) return { ok: false, error: 'Ollama is not running on this computer. Start it and ask again.' };
  const model = s.models.find((m) => m.here && m.best) || s.models.find((m) => m.here);
  if (!model) return { ok: false, error: 'There is no model on this computer yet. Load one on the left.' };
  try {
    const r = await ask('/api/chat', { model: model.id, stream: false, think: false, options: { num_ctx: 16384 }, messages: [{ role: 'system', content: rules }, ...turns.map((t) => ({ role: t.by === 'Person' ? 'user' : 'assistant', content: t.text }))] }, 300000);
    const a = await r.json();
    const text = String(a.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    return text ? { ok: true, text } : { ok: false, error: a.error || 'It gave no answer.' };
  } catch (e) {
    return { ok: false, error: e.name === 'TimeoutError' ? 'It took longer than five minutes, so it was stopped.' : `It could not answer: ${e.message}` };
  }
}
