// Small line drawings used on buttons, so a control can be a picture instead of a word.
// Each entry is the inside of a 24 by 24 drawing. "F" in front of a shape fills it.
const NS = 'http://www.w3.org/2000/svg';
const D = {
  play: ['Fpoly:7,4 20,12 7,20'],
  pause: ['Frect:6,4,4.5,16', 'Frect:13.5,4,4.5,16'],
  start: ['M6 5v14', 'Fpoly:19,5 9,12 19,19'],
  loop: ['M4 12a6 6 0 0 1 6-6h8', 'M15 3l3 3-3 3', 'M20 12a6 6 0 0 1-6 6H6', 'M9 21l-3-3 3-3'],
  home: ['rect:4,4,6.5,6.5', 'rect:13.5,4,6.5,6.5', 'rect:4,13.5,6.5,6.5', 'rect:13.5,13.5,6.5,6.5'],
  song: ['M9 18V5l11-2v13', 'circle:6.5,18,2.5', 'circle:17.5,16,2.5'],
  art: ['M4 20c0-3 2-4 4-4s3 1 3 3-2 3-4 3H4z', 'M10 15 19 4l2 2-9 11'],
  '3d': ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
  game: ['M7 8h10a4 4 0 0 1 4 4v2a3 3 0 0 1-5.5 1.6L14.5 14h-5l-1 1.6A3 3 0 0 1 3 14v-2a4 4 0 0 1 4-4z', 'M8 10.5v3', 'M6.5 12h3', 'Fcircle:16,12,1.2'],
  move: ['M12 3v18', 'M3 12h18', 'M9.5 5.5 12 3l2.5 2.5', 'M9.5 18.5 12 21l2.5-2.5', 'M5.5 9.5 3 12l2.5 2.5', 'M18.5 9.5 21 12l-2.5 2.5'],
  video: ['rect:3,5,18,14', 'Fpoly:10,9 15,12 10,15'],
  review: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'circle:12,12,3'],
  publish: ['M21 3 3 10l7 3 3 7z', 'M10 13 21 3'],
  players: ['circle:9,8,3', 'M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6', 'circle:17,9,2.5', 'M16.5 14c2.6.2 4.5 2 4.5 5'],
  story: ['M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z', 'M19 19v2H6'],
  helpers: ['M9 3v5', 'M15 3v5', 'M6 8h12v3a6 6 0 0 1-12 0z', 'M12 17v4'],
  music: ['M9 18V5l11-2v13', 'circle:6.5,18,2.5', 'circle:17.5,16,2.5'],
  build: ['M14 6a4 4 0 0 0 5 5l-9 9a2.1 2.1 0 0 1-3-3z', 'M14 6l3-3 4 4-3 3'],
  drums: ['ellipse:12,9,8,3', 'M4 9v7c0 1.7 3.6 3 8 3s8-1.3 8-3V9', 'M8 12v6', 'M16 12v6'],
  bass: ['M3 12c3-9 6-9 9 0s6 9 9 0'],
  guitar: ['circle:8.5,15.5,5', 'M12 12l8-8', 'M18 3l3 3', 'Fcircle:8.5,15.5,1.3'],
  vocals: ['M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z', 'M5 11a7 7 0 0 0 14 0', 'M12 18v3'],
  piano: ['rect:3,5,18,14', 'M9 13v6', 'M15 13v6', 'Frect:7.5,5,3,8', 'Frect:13.5,5,3,8'],
  other: ['M4 10v4', 'M8 7v10', 'M12 4v16', 'M16 8v8', 'M20 10v4'],
  part: ['M4 7h7', 'M9 12h8', 'M6 17h5', 'M15 17h5'],
  ear: ['M7 10a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5.5 1.5', 'M10 10a2 2 0 0 1 4 0'],
  undo: ['M9 5 4 10l5 5', 'M4 10h10a5 5 0 0 1 0 10h-3'],
  redo: ['M15 5l5 5-5 5', 'M20 10H10a5 5 0 0 0 0 10h3'],
  rec: ['Fcircle:12,12,7'],
  click: ['M8.5 21h7L13.2 4h-2.4z', 'M12 16l6-9', 'M8.9 17h6.2'],
  vol: ['M4 9v6h4l5 4V5L8 9z', 'M16 9a4 4 0 0 1 0 6'],
  search: ['circle:11,11,6', 'M20 20l-4.5-4.5'],
  phone: ['rect:7,3,10,18', 'M11 18h2'],
  desktop: ['rect:3,4,18,12', 'M9 20h6', 'M12 16v4'],
  theme: ['circle:12,12,8', 'Fpath:M12 4a8 8 0 0 1 0 16z'],
  reset: ['M4 12a8 8 0 1 0 3-6.2', 'M4 4v5h5'],
  zoom: ['circle:11,11,6', 'M20 20l-4.5-4.5', 'M8.5 11h5', 'M11 8.5v5'],
  tall: ['M12 3v18', 'M8 7l4-4 4 4', 'M8 17l4 4 4-4'],
  speed: ['M4 16a8 8 0 1 1 16 0', 'M12 16l4-6'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
  keep: ['M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9 6.6 19.8l1.1-6.1L3.2 9.4l6.1-.8z'],
  share: ['M12 15V4', 'M8 8l4-4 4 4', 'M5 12v8h14v-8'],
  keys: ['M3 6h18v12H3z', 'M9 6v7', 'M15 6v7', 'M9 18v-5', 'M15 18v-5'],
  tick: ['M4 12.5l5 5L20 6.5'],
  lock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
  flag: ['M6 21V4', 'M6 5h12l-3 4 3 4H6'],
  note: ['M4 5h16v11H10l-5 4v-4H4z', 'M8 9h8', 'M8 12h5'],
  chat: ['M4 5h16v11H10l-5 4v-4H4z'],
  more: ['Fcircle:5,12,1.8', 'Fcircle:12,12,1.8', 'Fcircle:19,12,1.8'],
  tool: ['M14 6a4 4 0 0 0 5 5l-9 9a2.1 2.1 0 0 1-3-3z'],
};

export function icon(name, size = 22) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  for (let spec of D[name] || D.tool) {
    const fill = spec[0] === 'F';
    if (fill) spec = spec.slice(1);
    let el;
    const [kind, rest] = /^(rect|circle|ellipse|poly|path):/.test(spec) ? [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)] : ['path', spec];
    const n = rest.split(',').map(Number);
    if (kind === 'rect') {
      el = document.createElementNS(NS, 'rect');
      ['x', 'y', 'width', 'height'].forEach((k, i) => el.setAttribute(k, n[i]));
    } else if (kind === 'circle') {
      el = document.createElementNS(NS, 'circle');
      ['cx', 'cy', 'r'].forEach((k, i) => el.setAttribute(k, n[i]));
    } else if (kind === 'ellipse') {
      el = document.createElementNS(NS, 'ellipse');
      ['cx', 'cy', 'rx', 'ry'].forEach((k, i) => el.setAttribute(k, n[i]));
    } else if (kind === 'poly') {
      el = document.createElementNS(NS, 'polygon');
      el.setAttribute('points', rest);
    } else {
      el = document.createElementNS(NS, 'path');
      el.setAttribute('d', rest);
    }
    if (fill) {
      el.setAttribute('fill', 'currentColor');
      el.setAttribute('stroke', 'none');
    }
    svg.append(el);
  }
  return svg;
}
export const hasIcon = (name) => Boolean(D[name]);
