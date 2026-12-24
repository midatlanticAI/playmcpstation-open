// The music editor's sums, checked without a browser.   node test/kit.mjs
import { valueAt, beatPos, timeOfBeat, fixTiming, stretches, rearrange, midiFile, drumRows } from '../web/studio-music-kit.js';
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `\n       ${detail}`}`); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

const beats = [0.5, 1.0, 1.52, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5]; // drifts a little, like a drummer
check('a line of points is read between its points', near(valueAt([{ t: 0, v: 1 }, { t: 2, v: 0 }], 0.5, 1), 0.75) && valueAt([], 3, 0.4) === 0.4 && valueAt([{ t: 1, v: 0.2 }], 9, 1) === 0.2);
check('time turns into beats and back along a drifting beat', near(beatPos(beats, 1.26), 1.5) && near(timeOfBeat(beats, 1.5), 1.26) && near(beatPos(beats, 0.25), -0.5));

const ns = [{ t: 1.04, d: 0.2, p: 60 }, { t: 1.30, d: 0.2, p: 62 }, { t: 2.2, d: 0.2, p: 64 }];
fixTiming(ns, beats, 2, 1, 0);
check('fix timing lands notes on the song\'s own half beats', near(ns[0].t, 1.0) && near(ns[1].t, 1.26) && near(ns[2].t, 2.25), JSON.stringify(ns.map((n) => n.t)));
const half = [{ t: 1.1, d: 0.1, p: 60 }];
fixTiming(half, beats, 1, 0.5, 0);
check('half strength moves a note half way', near(half[0].t, 1.05), String(half[0].t));
const sw = [{ t: 2.25, d: 0.1, p: 60 }, { t: 2.0, d: 0.1, p: 60 }];
fixTiming(sw, beats, 2, 1, 0.3);
check('swing makes every second step late and leaves the beat alone', near(sw[0].t, 2.0 + 0.5 * 0.65) && near(sw[1].t, 2.0), JSON.stringify(sw.map((n) => n.t)));

const state = {
  duration: 10,
  beats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  sections: [{ name: 'verse', t0: 0, t1: 4 }, { name: 'chorus', t0: 4, t1: 8 }],
  energy: [{ t: 1, e: 0.2 }, { t: 5, e: 0.9 }],
  lanes: [
    { clips: [{ t: 0, off: 0, d: 10, gain: 1, fi: 1, fo: 1 }], notes: null, auto: { vol: [{ t: 0, v: 1 }, { t: 8, v: 0 }] } },
    { clips: null, notes: [{ t: 1, d: 0.5, p: 60 }, { t: 5, d: 0.5, p: 64 }, { t: 7.8, d: 1, p: 65 }, { t: 9, d: 0.5, p: 67 }], auto: null },
  ],
};
const segs = stretches(state.duration, state.sections);
check('the song is cut into its sections plus the leftover end', segs.length === 3 && segs[2].t0 === 8 && segs[2].sec === null);
const twice = rearrange(state, [0, 1, 1, 2]);
check('playing the chorus twice makes the song longer', twice.duration === 14 && twice.sections.length === 3 && twice.sections[2].t0 === 8);
check('its notes come along both times', twice.lanes[1].notes.map((n) => n.t).join() === '1,5,7.8,9,11.8,13', twice.lanes[1].notes.map((n) => n.t).join());
check('a note is not left hanging past the end of its section', near(twice.lanes[1].notes[2].d, 0.2));
const cl = twice.lanes[0].clips;
check('the recording is cut at the joins and the second chorus plays the same sound', cl.length === 4 && cl[2].t === 8 && cl[2].off === 4 && cl[2].d === 4 && cl[3].off === 8 && cl[3].t === 12, JSON.stringify(cl));
check('fades stay only on the true ends', cl[0].fi === 1 && cl[0].fo === 0 && cl[3].fo === 1 && cl[1].fi === 0);
check('beats follow', twice.beats.length === 14 && twice.beats[8] === 8 && twice.beats[13] === 13, twice.beats.join());
check('a loudness line keeps its level through the move', near(valueAt(twice.lanes[0].auto.vol, 10, 1), 0.25, 0.01) && near(valueAt(twice.lanes[0].auto.vol, 2, 1), 0.75, 0.01), JSON.stringify(twice.lanes[0].auto.vol));
const cutOut = rearrange(state, [1, 2]);
check('taking the verse out starts the song at the chorus', cutOut.duration === 6 && cutOut.lanes[1].notes[0].t === 1 && cutOut.lanes[1].notes[0].p === 64 && cutOut.sections[0].name === 'chorus');
const swapped = rearrange(state, [1, 0, 2]);
check('swapping two sections keeps the length', swapped.duration === 10 && swapped.sections[0].name === 'chorus' && swapped.lanes[1].notes[0].p === 64);

const mid = midiFile([{ name: 'lead', notes: [{ t: 1.0, d: 0.5, p: 60, v: 90 }] }, { name: 'kit', isDrum: true, notes: [{ t: 0.5, d: 0.1, p: 36 }] }], beats, 120);
const str = String.fromCharCode(...mid);
check('the midi file has a header and three tracks', str.startsWith('MThd') && str.split('MTrk').length === 4 && mid[11] === 3);
check('a note two beats after the start of the file lands there, drums on the drum channel', str.includes(String.fromCharCode(0x87, 0x40, 0x90, 60, 90)) && str.includes(String.fromCharCode(0x99, 36, 100)));
check('a drum part shows the kit and any odd drum it already plays', drumRows([{ p: 36 }, { p: 56 }]).length === 11 && drumRows([{ p: 56 }]).at(-1) === 56);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
