// Challenges and creators: what is open to enter and on what terms, and what became of what you made.
// Everything here is asked from PlayMCP while the screen is up. Nothing is remembered as if it were still true:
// each answer carries the time it was given, and what PlayMCP does not say is shown as not said.

const EVERY = 60000;
const clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const web = (u) => (/^https:\/\//.test(u || '') ? u : null);

function signInFirst(h, signIn, what) {
  return h('div', { class: 'blank' }, h('p', {}, `sign in to see ${what}`), h('button', { class: 'go small', onclick: signIn }, 'sign in to playmcp'));
}
function left(deadline) {
  const ms = new Date(deadline) - Date.now();
  if (!(ms > 0)) return 'closed';
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const hr = Math.floor((m % 1440) / 60);
  const say = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return d ? `${say(d, 'day')} and ${say(hr, 'hour')} left` : hr ? `${say(hr, 'hour')} and ${say(m % 60, 'minute')} left` : `${say(m, 'minute')} left`;
}

export function mountChallenges(root, { h, icon, call, signedIn, signIn, games, start }) {
  let alive = true;
  let open = [];
  let which = null;
  let full = null; // the chosen one, in full
  let at = null;
  let trouble = '';
  let sure = false;
  let said = '';
  if (!signedIn) return root.replaceChildren(signInFirst(h, signIn, 'the open challenges')), () => {};

  async function look() {
    const r = await call('home', {});
    if (!alive) return;
    if (!r.ok) return (trouble = r.error), draw();
    // an answer without the list is not the same as an empty list
    if (!Array.isArray(r.inner?.challenges)) return (trouble = 'its answer did not hold the list of challenges.'), draw();
    open = r.inner.challenges;
    const one = open.find((c) => c.challengeId === which) || open[0];
    which = one?.challengeId || null;
    if (which) {
      const id = which;
      const f = await call('get_challenge', { challengeId: id });
      if (!alive || id !== which) return;
      if (!f.ok) return (trouble = f.error), draw();
      full = f.inner;
    } else full = null;
    trouble = '';
    at = new Date();
    draw();
  }
  const fact = (label, value) => h('div', { class: 'pe-fact' }, h('small', {}, label), h('b', {}, value));
  const text = (s) => String(s || '').trim().split(/\n{2,}/).map((p) => h('p', {}, p.trim()));

  function draw() {
    const c = full;
    const mine = new Set(games().map((g) => g.gameId));
    const rows = c?.allEntries || c?.leaderboard || [];
    const own = rows.filter((e) => mine.has(e.gameId));
    const enter = async () => {
      if (!sure) return (sure = true), draw();
      said = 'entering…';
      draw();
      const r = await start(c);
      if (!alive) return;
      sure = false;
      said = r.ok ? '' : r.error;
      draw();
    };
    root.replaceChildren(
      h('div', { class: 'people' },
        h('header', {},
          h('h1', {}, 'challenges'),
          h('p', { class: 'dim', role: 'status' }, trouble ? `playmcp could not be asked just now: ${trouble}${at ? ` this is from ${clock(at)}.` : ''}` : at ? `straight from playmcp, checked at ${clock(at)}. it checks again every minute.` : 'asking playmcp…', ' ', h('button', { class: 'ib text', onclick: look }, 'check now')),
          open.length > 1 ? h('div', { class: 'seg' }, open.map((o) => h('button', { class: o.challengeId === which ? 'on' : '', onclick: () => ((which = o.challengeId), (full = null), (sure = false), draw(), look()) }, o.title))) : null),
        !c ? (at && !which ? h('p', {}, 'no challenge is open right now.') : null) : [
          h('section', {},
            h('h2', {}, c.title),
            h('div', { class: 'pe-facts' },
              fact('ends', `${left(c.deadline)}, on ${new Date(c.deadline).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} your time`),
              fact('prizes', c.prize || 'not given'),
              fact('to enter', c.ticket || 'not given'),
              fact('song', c.trackSource === 'own' ? 'bring your own' : typeof c.track === 'string' ? c.track : c.track?.title || 'given by the challenge')),
            h('div', { class: 'pe-act' },
              c.joined ? h('span', {}, icon('keep', 18), 'you are in this one.') : c.status !== 'open' ? null : [sure ? h('span', {}, `this enters you for ${c.ticket === 'free' ? 'free' : `its ticket (${c.ticket})`} and makes a project for it.`) : null, h('button', { class: 'go small', onclick: enter }, sure ? 'yes, enter' : 'enter it'), sure ? h('button', { class: 'ib text', onclick: () => ((sure = false), draw()) }, 'not now') : null],
              web(c.page) ? h('a', { href: c.page, target: '_blank', rel: 'noopener' }, 'its page on playmcp') : null,
              said ? h('span', { class: 'bad' }, said) : null)),
          h('div', { class: 'pe-two' },
            h('section', {},
              h('h3', {}, 'what it asks for'),
              text(c.description || 'nothing written.'),
              c.brief ? [h('h3', {}, 'the brief'), text(c.brief)] : null,
              h('h3', {}, 'rules'),
              c.rules ? text(c.rules) : h('p', { class: 'dim' }, 'playmcp has written no separate rules for this one. what is on this page is everything it says.'),
              c.howToJoin ? [h('h3', {}, 'how to enter'), text(c.howToJoin)] : null,
              h('h3', {}, 'how it is won'),
              text(c.howToWin),
              c.rankedBy ? h('p', {}, `ranked by ${c.rankedBy}`) : null),
            h('section', {},
              h('h3', {}, own.length ? 'where you stand' : 'the board'),
              own.map((e) => h('p', { class: 'pe-own' }, h('b', {}, `${e.title.toLowerCase()} is number ${e.rank} of ${c.entries}.`), ' ', e.fun == null ? 'its score is not settled yet: too few people have played it.' : `its fun score is ${e.fun}.`)),
              h('ol', { class: 'pe-board' }, rows.map((e) =>
                h('li', { class: mine.has(e.gameId) ? 'mine' : '' }, h('i', {}, String(e.rank)), web(e.url) ? h('a', { href: e.url, target: '_blank', rel: 'noopener' }, e.title) : h('span', {}, e.title), h('small', {}, `by ${String(e.by || 'someone').replace(/^@/, '')}, ${e.plays} ${e.plays === 1 ? 'play' : 'plays'}`), h('b', { title: e.fun == null ? 'not settled: too few players so far' : 'fun score' }, e.fun ?? (e.provisional != null ? `(${e.provisional})` : ''))))),
              rows.some((e) => e.fun == null && e.provisional != null) ? h('small', { class: 'dim' }, 'scores in brackets are not settled yet.') : null)),
        ]),
    );
  }
  draw();
  look();
  const t = setInterval(() => !document.hidden && !sure && look(), EVERY);
  return () => ((alive = false), clearInterval(t));
}

export function mountCreators(root, { h, icon, call, signedIn, signIn, cover }) {
  let alive = true;
  let mine = null;
  let money = null;
  let others = [];
  let at = null;
  let trouble = '';
  let chosen = null;
  const heard = new Map(); // gameId -> comments
  if (!signedIn) return root.replaceChildren(signInFirst(h, signIn, 'your games')), () => {};

  async function look() {
    const [r, b] = await Promise.all([call('my_games', {}), call('home', {})]);
    if (!alive) return;
    if (r.ok) {
      mine = (Array.isArray(r.inner) ? r.inner : r.inner?.games) || [];
      // the earnings come as a second piece of the same answer
      money = r.beside?.creatorEarnings || money;
      for (const p of String(r.text || '').split(/\n\n(?=\{)/)) try { money = JSON.parse(p).creatorEarnings || money; } catch {}
      at = new Date();
      trouble = '';
      if (!mine.some((g) => g.gameId === chosen)) chosen = mine[0]?.gameId || null;
      if (chosen) hear(chosen);
    } else trouble = r.error;
    const ids = new Set((mine || []).map((g) => g.gameId));
    others = [];
    for (const c of (b.ok && b.inner?.challenges) || []) {
      const f = await call('get_challenge', { challengeId: c.challengeId });
      if (!alive) return;
      if (f.ok) others.push(...(f.inner.allEntries || []).filter((e) => !ids.has(e.gameId)).map((e) => ({ ...e, challenge: f.inner.title })));
    }
    draw();
  }
  async function hear(id) {
    if (heard.has(id)) return;
    const r = await call('game_feedback', { gameId: id });
    if (!alive) return;
    if (r.ok) heard.set(id, r.inner?.comments || []);
    draw();
  }
  function kit(g) {
    const url = web(g.url);
    const line = h('textarea', { rows: 2, 'aria-label': 'what to say with the link', value: `i made a playable music game: ${g.title.toLowerCase()}` });
    const say = h('small', { class: 'dim', role: 'status' });
    const copy = (t, w) => navigator.clipboard.writeText(t).then(() => (say.textContent = w), () => (say.textContent = 'this browser did not allow copying.'));
    const to = (make) => (e) => ((e.currentTarget.href = make(encodeURIComponent(line.value), encodeURIComponent(url))));
    const out = (word, make) => h('a', { class: 'ib text', target: '_blank', rel: 'noopener', href: '#', onclick: to(make) }, word);
    const notes = heard.get(g.gameId);
    const m = money?.byGame?.[g.gameId];
    const pic = cover(g.projectId);
    return h('section', { class: 'pe-kit' },
      pic ? h('img', { src: pic, alt: '' }) : null,
      h('h2', {}, g.title.toLowerCase()),
      h('p', { class: 'dim' }, [g.status, `${g.plays} ${g.plays === 1 ? 'play' : 'plays'}`, `${g.likes} ${g.likes === 1 ? 'like' : 'likes'}`, g.challenge ? `in ${g.challenge.toLowerCase()}${g.won ? ', which it won' : ''}` : ''].filter(Boolean).join(' · ')),
      url && g.status === 'published'
        ? [h('h3', {}, 'share it'), line,
            h('div', { class: 'st-steps' },
              h('button', { class: 'ib text', onclick: () => copy(`${line.value}\n${url}`, 'copied, words and link.') }, 'copy words and link'),
              h('button', { class: 'ib text', onclick: () => copy(url, 'link copied.') }, 'copy only the link'),
              out('x', (t, u) => `https://twitter.com/intent/tweet?text=${t}&url=${u}`),
              out('reddit', (t, u) => `https://www.reddit.com/submit?title=${t}&url=${u}`),
              out('facebook', (t, u) => `https://www.facebook.com/sharer/sharer.php?u=${u}`),
              navigator.share ? h('button', { class: 'ib text', onclick: () => navigator.share({ title: g.title, text: line.value, url }).catch(() => {}) }, 'another app') : null),
            say,
            h('p', {}, h('a', { href: url, target: '_blank', rel: 'noopener' }, 'open its page'), web(g.standaloneZip) ? [' or ', h('a', { href: g.standaloneZip, target: '_blank', rel: 'noopener' }, 'download the game as files')] : null)]
        : h('p', { class: 'dim' }, 'it is not published yet, so there is no page to share.'),
      m?.next ? h('p', { class: 'dim' }, `${m.views} views counted so far. the next creator payment for this game is $${m.next.usd} at ${m.next.views.toLocaleString()} views.`) : null,
      h('h3', {}, 'what players said'),
      !notes ? h('p', { class: 'dim' }, 'asking…') : notes.length ? h('ul', { class: 'pe-said' }, notes.slice(0, 50).map((n) => h('li', {}, String(n.text || n.comment || n.body || ''), h('small', { class: 'dim' }, ` ${String(n.by || n.author || n.user || '')}`)))) : h('p', { class: 'dim' }, 'no comments yet.'));
  }
  function draw() {
    const g = mine?.find((x) => x.gameId === chosen);
    const typing = root.querySelector('.pe-kit textarea');
    const kept = typing && root.dataset.kit === chosen ? typing.value : null;
    const focus = typing && document.activeElement === typing;
    root.dataset.kit = chosen || '';
    root.replaceChildren(
      h('div', { class: 'people' },
        h('header', {}, h('h1', {}, 'creators'), h('p', { class: 'dim', role: 'status' }, trouble ? `playmcp could not be asked just now: ${trouble}` : at ? `your games as playmcp has them, checked at ${clock(at)}.` : 'asking playmcp…', ' ', h('button', { class: 'ib text', onclick: () => (heard.clear(), look()) }, 'check now'))),
        mine && !mine.length ? h('p', {}, 'no published games yet. when you publish one, this is where you share it and read what players say.') : null,
        mine?.length ? h('div', { class: 'pe-two' },
          h('section', {}, h('h3', {}, 'your games'), h('div', { class: 'st-list' }, mine.map((x) => h('button', { class: `st-row1${x.gameId === chosen ? ' on' : ''}`, onclick: () => ((chosen = x.gameId), draw(), hear(chosen)) }, icon('game', 18), h('span', {}, x.title.toLowerCase()), h('small', {}, `${x.plays} plays`)))),
            others.length ? [h('h3', {}, 'what other creators are making'), h('div', { class: 'st-list' }, others.slice(0, 40).map((e) => h('a', { class: 'st-row1', href: web(e.url) || '#', target: '_blank', rel: 'noopener' }, icon('play', 18), h('span', {}, e.title.toLowerCase()), h('small', {}, `by ${String(e.by || 'someone').replace(/^@/, '')}`))))] : null),
          g ? kit(g) : null) : null),
    );
    const box = root.querySelector('.pe-kit textarea');
    if (box && kept !== null) ((box.value = kept), focus && box.focus());
  }
  draw();
  look();
  const t = setInterval(() => !document.hidden && look(), EVERY * 5);
  return () => ((alive = false), clearInterval(t));
}
