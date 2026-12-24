// The room: the person and the AI programs they use, in one conversation, with the task board
// and the pinned facts beside it. The programs join through the room connector on this pc.

const WHO = { person: 'you' };
const nameOf = (n) => WHO[n] || n;

export function mountRoom(root, { h, icon, api, store }) {
  let alive = true;
  let last = 0;
  let data = { members: [], pins: {}, tasks: [], messages: [] };
  let info = null;
  let to = store.get('room:to', '');
  let showDone = false;

  const side = h('div', { class: 'chat-side room-side' });
  const talk = h('div', { class: 'chat-talk' });
  const box = h('textarea', { rows: 2, placeholder: 'say it to the room, or drop the song\'s youtube link' });
  const toSel = h('select', { class: 'room-to', title: 'who hears this', onchange: () => ((to = toSel.value), store.set('room:to', to)) });
  const send = h('button', { class: 'go small', onclick: () => speak() }, 'say');
  const note = h('span', { class: 'dim' });
  root.replaceChildren(h('div', { class: 'chat room' }, side, h('div', { class: 'chat-main' }, talk, h('div', { class: 'chat-ask' }, box, h('div', { class: 'chat-askrow' }, h('div', { class: 'room-torow' }, h('span', { class: 'dim' }, 'to'), toSel, note), send)))));

  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      speak();
    }
  });

  const copy = (text, btn, word) => navigator.clipboard?.writeText(text).then(() => ((btn.textContent = 'copied'), setTimeout(() => (btn.textContent = word), 1400)));

  function drawSide() {
    const others = data.members.filter((m) => m.name !== 'person');
    const open = data.tasks.filter((t) => t.status !== 'done');
    const finished = data.tasks.filter((t) => t.status === 'done');
    const pins = Object.entries(data.pins);
    const taskRow = (t) =>
      h(
        'div',
        { class: `room-task ${t.status}` },
        h('b', {}, t.title),
        h('small', {}, [t.id, t.owner ? (t.status === 'done' ? `done by ${nameOf(t.owner)}` : `${nameOf(t.owner)} has it`) : 'open', t.files.length ? t.files.join(', ') : null].filter(Boolean).join(' · ')),
        t.note ? h('small', { class: 'room-note' }, t.note) : null,
        t.status !== 'done' ? h('button', { class: 'ib text', title: 'mark this finished', onclick: () => api('/api/room/done', { id: t.id }) }, 'finished') : null,
      );
    side.replaceChildren(
      ...[
        h('h3', {}, 'in the room'),
        h('div', { class: 'room-who' }, h('i', { class: 'on' }), h('b', {}, 'you')),
        ...others.map((m) => h('div', { class: 'room-who' }, h('i', { class: m.here ? 'on' : '' }), h('b', {}, m.name), h('small', {}, m.here ? 'here' : 'away'))),
        others.length ? null : h('p', { class: 'dim' }, 'no program has joined yet.'),
        info
          ? h(
              'details',
              { class: 'room-join', open: !others.length },
              h('summary', {}, 'bring a program in'),
              h('p', { class: 'dim' }, 'run one line once, in a terminal on this pc. the program then has the room as a connector.'),
              ...info.connect.map((c) => {
                const b = h('button', { class: 'ed-b', onclick: () => copy(c.line, b, `copy the line for ${c.label}`) }, `copy the line for ${c.label}`);
                return b;
              }),
              h('p', { class: 'dim' }, 'then tell it: "join the room and wait there".'),
            )
          : null,
        h('h3', {}, 'pinned'),
        ...(pins.length ? pins.map(([k, p]) => h('div', { class: 'room-pin' }, h('small', {}, `${k} · ${nameOf(p.by)}`), h('div', {}, p.value), h('button', { class: 'ib text', title: 'take this pin down', onclick: () => api('/api/room/pin', { key: k, value: '' }) }, 'take down'))) : [h('p', { class: 'dim' }, 'nothing pinned yet. the song, the project and the plan go here.')]),
        h('h3', {}, 'the board'),
        ...(open.length ? open.map(taskRow) : [h('p', { class: 'dim' }, 'no open work.')]),
        finished.length ? h('button', { class: 'ib text', onclick: () => ((showDone = !showDone), drawSide()) }, showDone ? 'hide finished work' : `show finished work (${finished.length})`) : null,
        ...(showDone ? finished.map(taskRow) : []),
      ].filter(Boolean),
    );
    const want = ['', ...others.map((m) => m.name)];
    if (!want.includes(to)) to = '';
    toSel.replaceChildren(...want.map((n) => h('option', { value: n, selected: n === to }, n || 'everyone')));
  }

  function drawTalk(stick) {
    const list = data.messages;
    talk.replaceChildren(
      ...(list.length
        ? list.map((m) =>
            m.kind === 'board'
              ? h('div', { class: 'room-line' }, m.text)
              : h('div', { class: `chat-turn ${m.from === 'person' ? 'you' : 'them'}` }, h('small', {}, `${nameOf(m.from)}${m.to ? ` → ${nameOf(m.to)}` : ''} · ${new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`), h('div', { class: 'chat-text' }, m.text)),
          )
        : [h('div', { class: 'blank' }, icon('chat', 70), h('p', {}, 'the room is empty'), h('small', {}, 'what you say here is heard by every program that has joined'))]),
    );
    if (stick) talk.scrollTop = talk.scrollHeight;
  }

  async function speak() {
    const text = box.value.trim();
    if (!text) return;
    box.value = '';
    const r = await api('/api/room/say', { text, to: to || null });
    note.textContent = r.ok ? '' : r.error || 'that was not sent.';
  }

  async function loop() {
    let first = true;
    while (alive) {
      const r = await api(`/api/room?after=${last}${first ? '' : '&hold=1'}`).catch(() => null);
      if (!alive) return;
      if (!r || !r.ok) {
        note.textContent = 'the room cannot be reached. is the station program running on this pc?';
        await new Promise((res) => setTimeout(res, 3000));
        continue;
      }
      note.textContent = '';
      const stick = first || talk.scrollHeight - talk.scrollTop - talk.clientHeight < 80;
      data = { members: r.members, pins: r.pins, tasks: r.tasks, messages: [...data.messages, ...r.messages].slice(-400) };
      last = r.last;
      if (r.connect) info = { connect: r.connect };
      drawSide();
      if (first || r.messages.length) drawTalk(stick);
      first = false;
    }
  }

  drawSide();
  drawTalk(true);
  loop();
  return () => (alive = false);
}
