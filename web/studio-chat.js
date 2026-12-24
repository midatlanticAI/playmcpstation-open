// Talking with the AI programs installed on this PC, beside the work.
// The local app runs the program the person already has (their own sign-in, their own plan),
// hands it the conversation, and brings back its answer. Nothing is sent anywhere else.

export function mountChat(root, { h, icon, api, store, about, places }) {
  let list = [];
  let who = store.get('chat:who', '');
  let busy = false;
  let timer = null;
  const key = () => `chat:${who}:${places.project || '-'}`;
  const turns = () => store.get(key(), []);

  const side = h('div', { class: 'chat-side' });
  const talk = h('div', { class: 'chat-talk' });
  const box = h('textarea', { rows: 2, placeholder: 'ask about your project, your song, your game, or what to do next' });
  const send = h('button', { class: 'go small', onclick: () => ask() }, 'ask');
  const wait = h('span', { class: 'dim' });
  root.replaceChildren(h('div', { class: 'chat' }, side, h('div', { class: 'chat-main' }, talk, h('div', { class: 'chat-ask' }, box, h('div', { class: 'chat-askrow' }, wait, send)))));

  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      ask();
    }
  });

  function drawSide() {
    const can = list.filter((it) => it.chat);
    side.replaceChildren(
      ...[
      h('h3', {}, 'who to ask'),
      ...list.map((it) =>
        h(
          'button',
          { class: `chat-who${it.id === who ? ' on' : ''}`, disabled: !it.chat || !it.found, onclick: () => ((who = it.id), store.set('chat:who', who), drawSide(), drawTalk()) },
          icon(it.id === 'meshy' ? '3d' : 'chat', 22),
          h('div', {}, h('b', {}, it.label), h('small', {}, it.found ? (it.chat ? 'on this pc · ready' : 'on this pc · no chat yet') : it.needsKey ? 'needs your key · not built yet' : 'not installed')),
        ),
      ),
      h('p', { class: 'dim' }, can.length ? 'these are the AI programs on this pc. they answer with your own sign-in and plan. they can read and explain; they cannot press the studio\'s buttons or spend your credits.' : 'no AI program was found on this pc. install claude code or codex and it appears here.'),
      who ? h('button', { class: 'ed-b', title: 'opens the program itself in a terminal window on this pc, signed in as you', onclick: async (e) => { const r = await api('/api/terminal', { helper: who }); e.target.textContent = r.ok ? 'opened on your pc' : r.error || 'it could not be opened'; } }, 'open it in a terminal') : null,
      turns().length ? h('button', { class: 'ib text', onclick: () => (store.set(key(), []), drawTalk(), drawSide()) }, 'start a new chat') : null,
      ].filter(Boolean),
    );
  }

  function drawTalk() {
    const t = turns();
    const name = list.find((it) => it.id === who)?.label || 'the helper';
    talk.replaceChildren(
      ...(t.length
        ? t.map((m) => h('div', { class: `chat-turn ${m.by === 'you' ? 'you' : 'them'}${m.bad ? ' bad' : ''}` }, h('small', {}, m.by === 'you' ? 'you' : name), h('div', { class: 'chat-text' }, m.text)))
        : [h('div', { class: 'blank' }, icon('chat', 70), h('p', {}, who ? `ask ${name} anything about what you are making` : 'pick who to ask, on the left'), h('small', {}, 'it is told which project and song you have open'))]),
    );
    talk.scrollTop = talk.scrollHeight;
  }

  async function ask() {
    const text = box.value.trim();
    if (!text || busy) return;
    if (!who) return (wait.textContent = 'pick who to ask, on the left.');
    const mine = key();
    const t = [...turns(), { by: 'you', text }];
    store.set(mine, t.slice(-40));
    box.value = '';
    busy = true;
    send.disabled = true;
    drawTalk();
    const t0 = Date.now();
    timer = setInterval(() => (wait.textContent = `thinking… ${Math.round((Date.now() - t0) / 1000)}s`), 500);
    const r = await api('/api/chat', { helper: who, about: about(), turns: t.slice(-16) });
    clearInterval(timer);
    wait.textContent = '';
    busy = false;
    send.disabled = false;
    store.set(mine, [...store.get(mine, []), r.ok ? { by: who, text: r.text } : { by: who, text: r.error || 'no answer came back.', bad: true }].slice(-40));
    drawTalk();
    drawSide();
  }

  api('/api/integrations').then((r) => {
    list = r.list || [];
    if (!list.some((it) => it.id === who && it.chat && it.found)) who = list.find((it) => it.chat && it.found)?.id || '';
    drawSide();
    drawTalk();
  });
  drawTalk();
  return () => clearInterval(timer);
}
