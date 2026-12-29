// Workshop circuit page: draws circuit.json as a schematic and runs it live with sim.js.
// Current flows as moving dots (speed = how much current), wires are coloured by voltage, switches and
// buttons are clickable, pots have sliders, probes draw on a scope, stages walk through how it works.

import { makeSim, pickDt, parseValue, isGround, normType, PIN_NAMES } from './sim.js';
import { planBoard, drawBoard } from './breadboard.js';
import { makeSound, showCredits } from '../sound.js';
import { makeVoice } from '../voice.js';
import { realGlass } from '../glass.js';
import { post, showError, installErrorHandlers, h, esc, mod, initialTheme, applyTheme } from '../common.js';

export async function boot(url = './circuit.json') {
  installErrorHandlers();
  let def;
  try {
    const r = await fetch(new URL(url, location.href), { cache: 'no-store' });
    def = await r.json();
  } catch (e) {
    showError(`Could not load circuit.json: ${e.message || e}`);
    return;
  }
  try { run(def); } catch (e) { showError(String(e.stack || e)); }
}

const G = 40; // px per grid unit
const ICON = {
  prev: '<svg viewBox="0 0 16 16"><path d="M4 3v10M13 3 6 8l7 5z"/></svg>',
  next: '<svg viewBox="0 0 16 16"><path d="M12 3v10M3 3l7 5-7 5z"/></svg>',
  play: '<svg viewBox="0 0 16 16"><path d="M5 3l8 5-8 5z"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><path d="M5 3v10M11 3v10"/></svg>',
};

// pin positions in grid units (before rotation), per type
const TWO = [[-1, 0], [1, 0]];
const PINS = {
  battery: TWO, dc: TWO, ac: TWO, clock: TWO, resistor: TWO, capacitor: TWO, inductor: TWO, diode: TWO, led: TWO, zener: TWO,
  switch: TWO, pushbutton: TWO, lamp: TWO, motor: TWO, buzzer: TWO,
  pot: [[-1, 0], [0, -1], [1, 0]],
  npn: [[0.5, -1], [-1, 0], [0.5, 1]], pnp: [[0.5, -1], [-1, 0], [0.5, 1]], nmos: [[0.5, -1], [-1, 0], [0.5, 1]],
  opamp: [[-1.5, 0.5], [-1.5, -0.5], [1.5, 0]],
  and: [[-1.5, -0.5], [-1.5, 0.5], [1.5, 0]], or: [[-1.5, -0.5], [-1.5, 0.5], [1.5, 0]], nand: [[-1.5, -0.5], [-1.5, 0.5], [1.5, 0]],
  nor: [[-1.5, -0.5], [-1.5, 0.5], [1.5, 0]], xor: [[-1.5, -0.5], [-1.5, 0.5], [1.5, 0]], xnor: [[-1.5, -0.5], [-1.5, 0.5], [1.5, 0]],
  not: [[-1.5, 0], [1.5, 0]],
  timer555: [[0, 2.5], [-2, 1], [2, 0], [2, -1], [2, 1], [-2, 0], [-2, -1], [0, -2.5]],
  dff: [[-2, -1], [-2, 1], [2, -1], [2, 1]],
  counter: [[-2, 0], [2, -1.5], [2, -0.5], [2, 0.5], [2, 1.5]],
  sevenseg: [[-2, -1.5], [-2, -1], [-2, -0.5], [-2, 0], [-2, 0.5], [-2, 1], [-2, 1.5], [0, 2.5]],
  relay: [[-2, -0.5], [-2, 0.5], [2, -0.5], [2, 0.5]],
  ground: [[0, 0]],
};

function fmt(v, unit) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const [d, p] = a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : a >= 1 || a === 0 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : a >= 1e-6 ? [1e-6, 'µ'] : a >= 1e-9 ? [1e-9, 'n'] : [1e-12, 'p'];
  const n = v / d;
  return `${Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)} ${p}${unit}`;
}
const UNIT = { resistor: 'Ω', pot: 'Ω', lamp: 'Ω', capacitor: 'F', inductor: 'H', battery: 'V', dc: 'V', ac: 'V', clock: 'V', zener: 'V' };

export function run(def) {
  installErrorHandlers();
  let theme = initialTheme();
  applyTheme(theme);
  document.title = (def.title || 'Circuit').replace(/<[^>]+>/g, '');
  const sim = makeSim(def);
  if (sim.problems.length) throw new Error(`circuit.json problems:\n- ${sim.problems.join('\n- ')}`);
  const dt = pickDt(def, sim);
  const baseScale = parseValue(def.timescale, 1);            // simulated seconds per real second at 1x
  const chapters = (def.chapters || []).map((c, i) => ({ ...c, color: c.color || ['#3b82f6', '#f59e0b', '#ef4444', '#64748b', '#22c55e', '#a855f7'][i % 6] }));

  // ---------- DOM ----------
  document.body.classList.add('ws', 'ws-circuit');
  realGlass('.ws-bar, .ws-block, .ws-info, .ws-chip, .ws-back, .ws-toast, .ws-quiz-card, .ws-left, #ws-error');
  const app = h('div', 'ws-app');
  app.innerHTML = `
    <div class="ws-stage"><svg class="cx-svg"><defs></defs><g class="cx-view"><g class="cx-schem"><g class="cx-wires"></g><g class="cx-dots"></g><g class="cx-parts"></g><g class="cx-text"></g></g><g class="cx-board"></g></g></svg></div>
    <header class="ws-head">
      <div class="ws-kicker">${esc(def.kicker || 'Workshop · circuit')}</div>
      <h1>${def.title || 'Circuit'}</h1>
      ${def.subtitle ? `<p class="ws-sub">${def.subtitle}</p>` : ''}
    </header>
    <aside class="ws-left">
      <div class="ws-chapter-now"><div class="ws-chapter-num"></div><div class="ws-chapter-name"></div><p class="ws-chapter-text"></p></div>
      <div class="ws-chapters"></div>
    </aside>
    <aside class="ws-right">
      <div class="ws-info" hidden>
        <div class="ws-sec"><span>Part</span><span class="ws-info-nav"><button data-p="-1">‹</button><button data-p="1">›</button><button class="ws-x">×</button></span></div>
        <div class="ws-info-name"></div><p class="ws-info-text"></p><dl class="cx-live"></dl>
        <div class="ws-info-btns"><button class="ws-btn ws-say">Explain aloud</button><button class="ws-btn ws-ask">Ask</button></div>
      </div>
      <div class="ws-block cx-build" hidden><div class="ws-sec"><span>Build it yourself</span><span class="cx-build-n"></span></div><ol class="cx-steps"></ol><p class="cx-note"></p></div>
      <div class="ws-block cx-controls-wrap"><div class="ws-sec">Controls</div><div class="ws-controls"></div></div>
      <div class="ws-block cx-scope-wrap"><div class="ws-sec"><span>Scope</span><span class="cx-scope-win"></span></div><canvas class="cx-scope" width="480" height="220"></canvas><div class="cx-legend"></div></div>
      <div class="ws-block ws-readouts-wrap"><div class="ws-sec">Live readouts</div><dl class="ws-readouts"></dl></div>
      <div class="ws-block ws-facts-wrap"><div class="ws-sec">Facts</div><dl class="ws-facts"></dl></div>
    </aside>
    <footer class="ws-bar">
      <div class="ws-transport">
        <button class="ws-round" data-k="prev" title="Previous stage">${ICON.prev}</button>
        <button class="ws-round ws-play" data-k="play" title="Run / pause (Space)">${ICON.pause}</button>
        <button class="ws-round" data-k="next" title="Next stage">${ICON.next}</button>
      </div>
      <div class="cx-time"><b>0.000 s</b><small>simulated</small></div>
      <div class="ws-seg cx-views" title="The circuit as a diagram, as real parts on a breadboard, or both"><button data-v="diagram" class="on">Diagram</button><button data-v="board">Breadboard</button><button data-v="both">Both</button></div>
      <div class="ws-seg ws-speeds"></div>
      <div class="ws-tools">
        <button class="ws-pill on" data-t="labels">Labels</button>
        <button class="ws-pill on" data-t="dots" title="Current shown as moving dots">Current</button>
        <button class="ws-pill on" data-t="volts" title="Wires coloured by voltage">Voltage</button>
        <button class="ws-pill" data-t="sound">Sound</button>
        <button class="ws-pill" data-t="narrate">Voice</button>
        <button class="ws-pill ws-details" data-k="details">Details</button>
        ${def.quiz?.length ? '<button class="ws-btn" data-k="quiz">Quiz</button>' : ''}
        <button class="ws-btn" data-k="restart" title="Switch off and on again">Restart</button>
      </div>
    </footer>
    <div class="ws-toast" hidden></div>
    <div class="ws-quiz" hidden></div>`;
  document.body.appendChild(app);
  const $ = (s) => app.querySelector(s);
  const placePanels = () => { $('.ws-left').style.top = `${Math.round($('.ws-head').getBoundingClientRect().bottom + 18)}px`; };
  placePanels(); addEventListener('resize', placePanels); document.fonts?.ready.then(placePanels);
  const svg = $('.cx-svg'), view = $('.cx-view');
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent?.appendChild(e); return e; };

  const st = { running: true, speed: 1, labels: true, dots: true, volts: true, sound: false, narrate: false, selected: null, focus: null, details: false, chapter: -1, view: 'diagram', net: null };
  const snd = makeSound();
  const voice = makeVoice(post, (t) => toast(t));

  // ---------- geometry ----------
  const rotP = ([x, y], rot, flip) => {
    if (flip) x = -x;
    const r = ((Math.round((rot || 0) / 90) % 4) + 4) % 4;
    return r === 0 ? [x, y] : r === 1 ? [-y, x] : r === 2 ? [-x, -y] : [y, -x];
  };
  const comps = sim.comps.filter((c) => !c.bad);
  comps.forEach((c, i) => {
    const at = Array.isArray(c.at) ? c.at : [i * 3, 0];
    c.cx = at[0] * G; c.cy = at[1] * G;
    c.pinXY = (PINS[c.type] || TWO).map((p) => { const [x, y] = rotP(p, c.rot, c.flip); return [c.cx + x * G, c.cy + y * G, x, y]; });
  });

  // ---------- symbols (drawn in local coords, x right, unrotated, 1 unit = G px) ----------
  const ink = 'cx-ink';
  function symbol(c, g) {
    const L = (d, cls = ink) => el('path', { d, class: cls }, g);
    const C = (x, y, r, cls = ink) => el('circle', { cx: x, cy: y, r, class: cls }, g);
    const T = (x, y, s, cls = 'cx-pin') => { const t = el('text', { x, y, class: cls }, g); t.textContent = s; return t; };
    const lead = (x1, x2) => L(`M${-G} 0H${x1}M${x2} 0H${G}`);
    switch (c.type) {
      case 'resistor': lead(-20, 20); L('M-20 0l3.3-7 6.7 14 6.7-14 6.7 14 6.7-14 6.6 14 3.3-7'); break;
      case 'pot': lead(-20, 20); L('M-20 0l3.3-7 6.7 14 6.7-14 6.7 14 6.7-14 6.6 14 3.3-7'); L(`M0 ${-G}V-11`); L('M-4-15 0-9 4-15', 'cx-ink cx-fill'); break;
      case 'capacitor': lead(-5, 5); L('M-5-13V13M5-13V13', 'cx-ink cx-thick'); T(-13, -16, '+', 'cx-sign'); break;
      case 'inductor': lead(-20, 20); L('M-20 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0a5 5 0 0 1 10 0'); break;
      case 'diode': case 'led': case 'zener':
        lead(-9, 9); L('M-9-10V10L9 0Z', 'cx-ink cx-fill');
        L(c.type === 'zener' ? 'M13-12L9-10V10L5 12' : 'M9-10V10', 'cx-ink cx-thick');
        if (c.type === 'led') { c.glow = C(0, 0, 24, 'cx-glow'); L('M4-14l7-8M9-12l7-8', 'cx-ink cx-thin'); L('M9-22l2 0 0 2M14-20l2 0 0 2', 'cx-ink cx-thin'); }
        break;
      case 'battery': lead(-6, 6); L('M-6-15V15', 'cx-ink cx-thick'); L('M6-8V8', 'cx-ink cx-thicker'); T(-17, -14, '+', 'cx-sign'); break;
      case 'dc': lead(-14, 14); C(0, 0, 14); T(-8, 4, '+', 'cx-sign'); T(4, 4, '−', 'cx-sign'); break;
      case 'ac': lead(-14, 14); C(0, 0, 14); L('M-8 0c3-9 5-9 8 0s5 9 8 0'); break;
      case 'clock': lead(-14, 14); C(0, 0, 14); L('M-8 5V-5H0V5H8V-5'); break;
      case 'switch': lead(-12, 12); C(-12, 0, 2.6, 'cx-ink cx-fill'); C(12, 0, 2.6, 'cx-ink cx-fill'); c.lever = L('M-12 0L11-11', 'cx-ink cx-thick'); break;
      case 'pushbutton': lead(-12, 12); C(-12, 0, 2.6, 'cx-ink cx-fill'); C(12, 0, 2.6, 'cx-ink cx-fill'); c.lever = L('M-14-9H14M0-9V-18M-6-18H6', 'cx-ink cx-thick'); break;
      case 'lamp': lead(-14, 14); c.glow = C(0, 0, 30, 'cx-glow'); C(0, 0, 14); L('M-10-10L10 10M-10 10L10-10'); break;
      case 'motor': lead(-14, 14); C(0, 0, 14); T(-6, 5, 'M', 'cx-big'); c.spin = L('M0-14V-9', 'cx-ink cx-thick'); break;
      case 'buzzer': lead(-12, 12); L('M-12-6H12V6H-12Z'); L('M-8-6V-14H8V-6'); c.glow = C(0, -10, 22, 'cx-glow'); break;
      case 'npn': case 'pnp': case 'nmos': {
        C(4, 0, 20);
        L(`M${-G} 0H-6`);
        if (c.type === 'nmos') {
          L('M-6-12V12', 'cx-ink cx-thick'); L('M0-12V12', 'cx-ink cx-thick');
          L(`M0-8H20V${-G}M0 8H20V${G}`); L('M8 8l-5 0', 'cx-ink'); L('M8 4l-5 4 5 4', 'cx-ink cx-fill');
        } else {
          L('M-6-12V12', 'cx-ink cx-thick');
          L(`M-6-5L20-20V${-G}M-6 5L20 20V${G}`);
          L(c.type === 'npn' ? 'M10 14l10 6-3-11' : 'M0 9l-6-4 10-1', 'cx-ink cx-fill');
        }
        break;
      }
      case 'opamp': L('M-40-34V34L40 0Z'); L(`M-60 20H-40M-60-20H-40M40 0H60`); T(-34, 24, '+', 'cx-sign'); T(-34, -15, '−', 'cx-sign'); break;
      case 'and': case 'nand': L('M-40-30H-4A30 30 0 0 1-4 30H-40Z'); L('M-60-20H-40M-60 20H-40'); L(c.type === 'nand' ? 'M34 0H60' : 'M26 0H60'); if (c.type === 'nand') C(30, 0, 4); break;
      case 'or': case 'nor': case 'xor': case 'xnor':
        L('M-40-30Q-24 0-40 30Q10 30 28 0Q10-30-40-30Z'); L('M-60-20H-33M-60 20H-33');
        if (c.type === 'xor' || c.type === 'xnor') L('M-48-30Q-32 0-48 30');
        L(c.type === 'nor' || c.type === 'xnor' ? 'M36 0H60' : 'M28 0H60'); if (c.type === 'nor' || c.type === 'xnor') C(32, 0, 4); break;
      case 'not': L('M-30-22V22L22 0Z'); C(26, 0, 4); L('M-60 0H-30M30 0H60'); break;
      case 'timer555': case 'dff': case 'counter': case 'relay': case 'sevenseg': {
        const box = { timer555: [60, 80], dff: [60, 70], counter: [60, 80], relay: [60, 50], sevenseg: [56, 80] }[c.type];
        el('rect', { x: -box[0], y: -box[1], width: box[0] * 2, height: box[1] * 2, rx: 6, class: 'cx-ink cx-box' }, g);
        const names = PIN_NAMES[c.type];
        const label = { timer555: '555', dff: 'D FLIP-FLOP', counter: 'COUNTER', relay: 'RELAY', sevenseg: '' }[c.type];
        T(0, c.type === 'relay' ? -box[1] + 16 : 4, label, 'cx-chip');
        (PINS[c.type] || []).forEach(([px, py], i) => {
          const x = px * G, y = py * G;
          const ix = Math.max(-box[0], Math.min(box[0], x)), iy = Math.max(-box[1], Math.min(box[1], y));
          L(`M${x} ${y}L${ix} ${iy}`);
          const tx = ix + (x < -box[0] + 1 ? 6 : x > box[0] - 1 ? -6 : 0), ty = iy + (y > box[1] - 1 ? -8 : y < -box[1] + 1 ? 14 : 4);
          const t = T(tx, ty, names[i]); t.setAttribute('text-anchor', x < -box[0] + 1 ? 'start' : x > box[0] - 1 ? 'end' : 'middle');
        });
        if (c.type === 'sevenseg') {
          const S = { a: 'M-14-46H14', b: 'M17-43V-3', c: 'M17 3V43', d: 'M-14 46H14', e: 'M-17 3V43', f: 'M-17-43V-3', g: 'M-14 0H14' };
          c.segs = 'abcdefg'.split('').map((k) => L(S[k], 'cx-seg'));
        }
        if (c.type === 'relay') { c.lever = L('M30-20L50 0', 'cx-ink cx-thick'); L('M-40-20h8v40h-8', 'cx-ink'); }
        break;
      }
      case 'ground': L('M0 0V10M-12 10H12M-7 15H7M-3 20H3'); break;
      default: C(0, 0, 14); break;
    }
  }

  const partsG = $('.cx-parts'), textG = $('.cx-text'), wiresG = $('.cx-wires'), dotsG = $('.cx-dots');
  for (const c of comps) {
    const g = el('g', { class: `cx-part cx-${c.type}`, transform: `translate(${c.cx} ${c.cy}) rotate(${c.rot || 0})${c.flip ? ' scale(-1 1)' : ''}` }, partsG);
    el('rect', { x: -G * 1.1, y: -G * 1.1, width: G * 2.2, height: G * 2.2, class: 'cx-hit' }, g);
    symbol(c, g);
    c.g = g;
    if (c.type !== 'ground') {
      const v = UNIT[c.type] ? fmt(parseValue(c.value, 0), UNIT[c.type]) : c.type === 'led' ? `${c.color || 'red'} LED` : '';
      const r = ((Math.round((c.rot || 0) / 90) % 4) + 4) % 4;
      const vertical = r % 2 === 1 && Object.is(PINS[c.type], TWO);
      const big = ['timer555', 'dff', 'counter', 'relay', 'sevenseg', 'opamp'].includes(c.type);
      const tx = c.cx + (vertical ? 24 : 0), ty = c.cy + (vertical ? 4 : big ? -G * 2.3 : -24);
      const t = el('text', { x: tx, y: ty, class: 'cx-label', 'text-anchor': vertical ? 'start' : 'middle' }, textG);
      t.innerHTML = `<tspan class="cx-id">${esc(c.label || c.id)}</tspan>${v ? `<tspan dx="5">${esc(v)}</tspan>` : ''}`;
      c.text = t;
    }
    g.addEventListener('click', (e) => { if (c.type === 'switch') { c.closed = !c.closed; flipped(); } select(c); e.stopPropagation(); });
    if (c.type === 'pushbutton') holdable(g, c);
  }
  function flipped() { snd.ui.play('switch', { gain: 0.6 }); ctlSync.forEach((f) => f()); }
  function holdable(g, c) {
    g.addEventListener('pointerdown', (e) => { c.closed = true; snd.ui.play('button', { gain: 0.6 }); ctlSync.forEach((f) => f()); g.setPointerCapture(e.pointerId); });
    const up = () => { if (!c.closed) return; c.closed = false; snd.ui.play('button', { gain: 0.4, pitch: 0.9 }); ctlSync.forEach((f) => f()); };
    g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  }

  // ---------- wires: each net is a tree of right-angle wires between its pins (ground gets its own symbols) ----------
  const nets = new Map();
  for (const c of comps) c.n?.forEach((ni, k) => {
    if (c.type === 'ground') return;
    const name = c.pins[k];
    if (isGround(name)) {
      const [x, y, ox, oy] = c.pinXY[k];
      // a ground symbol at the pin, pointing away from the part
      const len = Math.hypot(ox, oy) || 1;
      const dx = ox / len, dy = oy / len;
      const down = Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? 0 : 180) : dx > 0 ? -90 : 90;
      const g = el('g', { transform: `translate(${x + dx * 8} ${y + dy * 8}) rotate(${down})`, class: 'cx-gnd' }, wiresG);
      el('path', { d: 'M0-8V4M-11 4H11M-7 9H7M-3 14H3', class: 'cx-ink cx-thin' }, g);
      return;
    }
    if (!nets.has(ni)) nets.set(ni, { name, pins: [] });
    nets.get(ni).pins.push({ c, k, x: c.pinXY[k][0], y: c.pinXY[k][1], ox: c.pinXY[k][2], oy: c.pinXY[k][3] });
  });
  const wires = [];
  for (const [ni, net] of nets) {
    const P = net.pins;
    // merge pins at the same point
    if (P.length < 2) continue;
    const inTree = [0], parent = new Array(P.length).fill(-1), done = new Set([0]);
    while (done.size < P.length) {
      let best = null;
      for (const i of done) for (let j = 0; j < P.length; j++) {
        if (done.has(j)) continue;
        const d = Math.abs(P[i].x - P[j].x) + Math.abs(P[i].y - P[j].y);
        if (!best || d < best.d) best = { i, j, d };
      }
      parent[best.j] = best.i; done.add(best.j); inTree.push(best.j);
    }
    net.order = inTree; net.parent = parent;
    net.edges = [];
    for (const j of inTree.slice(1)) {
      const a = P[j], b = P[parent[j]];
      // leave a pin along its outward direction first
      const horizFirst = Math.abs(a.ox) >= Math.abs(a.oy);
      const pts = horizFirst ? [[a.x, a.y], [b.x, a.y], [b.x, b.y]] : [[a.x, a.y], [a.x, b.y], [b.x, b.y]];
      const d = `M${pts[0][0]} ${pts[0][1]}L${pts[1][0]} ${pts[1][1]}L${pts[2][0]} ${pts[2][1]}`;
      const path = el('path', { d, class: 'cx-wire' }, wiresG);
      path.addEventListener('click', (ev) => { ev.stopPropagation(); pickNet(name0(net.name)); });
      const len = Math.abs(pts[1][0] - pts[0][0]) + Math.abs(pts[1][1] - pts[0][1]) + Math.abs(pts[2][0] - pts[1][0]) + Math.abs(pts[2][1] - pts[1][1]);
      const e = { net: ni, from: j, to: parent[j], len, path, dots: el('path', { d, class: 'cx-dot' }, dotsG), phase: 0 };
      net.edges.push(e); wires.push(e);
    }
    // junction dots where three or more wire ends meet at one pin
    const deg = new Array(P.length).fill(0);
    for (const j of inTree.slice(1)) { deg[j]++; deg[parent[j]]++; }
    deg.forEach((d, i) => { if (d >= 2) el('circle', { cx: P[i].x, cy: P[i].y, r: 3.2, class: 'cx-junction' }, wiresG); });
  }
  // dots through two-pin parts too, so the current is seen passing through them
  const through = comps.filter((c) => c.pinXY?.length === 2 && c.type !== 'ground').map((c) => {
    const [a, b] = c.pinXY;
    return { comp: c, len: Math.hypot(b[0] - a[0], b[1] - a[1]), phase: 0, dots: el('path', { d: `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`, class: 'cx-dot' }, dotsG) };
  });

  // Moving dots are one dashed line per wire (a zero-length dash with round ends is a dot), so moving them all costs one
  // attribute per wire instead of one element per dot.
  const SPACING = 18;
  function moveDots(path, I, dts) {
    const a = Math.abs(I), show = st.dots && a > 1e-6;
    if (path.shown !== show) { path.shown = show; path.dots.style.display = show ? '' : 'none'; }
    if (!show) return;
    const speed = Math.min(150, Math.max(10, 28 * Math.log10(a / 1e-6))) * Math.sign(I) * (st.running ? 1 : 0);
    path.phase = mod(path.phase + speed * dts, SPACING);
    const o = (SPACING - path.phase).toFixed(1);
    if (o !== path.o) { path.o = o; path.dots.setAttribute('stroke-dashoffset', o); }
  }

  // ---------- the same circuit on a breadboard (built the first time it is opened) ----------
  const schemG = $('.cx-schem'), boardG = $('.cx-board');
  const name0 = (n) => (isGround(n) ? 'gnd' : String(n));
  let board = null;
  function makeBoard() {
    if (board !== null) return board;
    let plan = null;
    try { plan = planBoard(sim.comps, sim.logicV); } catch (e) { console.error(e); }
    if (!plan) { board = false; return false; }
    board = drawBoard(plan, {
      el, parent: boardG, fmt,
      onPart: (c) => select(c), onNet: (n) => pickNet(n),
      onSwitch: (c) => { c.closed = !c.closed; flipped(); }, onButton: (g, c) => holdable(g, c),
    });
    for (const w of board.wires) w.dots = el('path', { d: w.g.lastElementChild.previousElementSibling ? w.g.querySelector('.bb-wire-core').getAttribute('d') : '', class: 'cx-dot' }, w.g);
    const list = $('.cx-steps');
    board.steps.forEach((s) => {
      const li = h('li', '', `${s.w ? `<i style="background:${s.w.colour}"></i>` : ''}<span>${esc(s.t)}</span>`);
      li.onclick = () => { const on = li.classList.contains('on'); clearPick(); if (on) return; if (s.w) { board.wire(s.w); } else select(s.c, true); li.classList.add('on'); };
      list.appendChild(li);
    });
    $('.cx-build-n').textContent = `${board.steps.length} steps`;
    $('.cx-note').textContent = board.notes.join(' ');
    if (st.selected) board.select(st.selected);
    if (st.focus) board.dim(st.focus);
    return board;
  }
  function pickNet(n) {
    const same = st.net === n; clearPick(); if (same) return;
    st.net = n;
    for (const net of nets.values()) for (const e of net.edges || []) e.path.classList.toggle('on', name0(net.name) === n);
    if (board) board.net(n);
  }
  function clearPick() {
    st.net = null; wiresG.querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
    if (board) { board.net(null); board.wire(null); }
    $('.cx-steps').querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
    if (st.selected) select(null);
  }
  function setView(v) {
    if (v !== 'diagram' && !makeBoard()) { toast('This circuit is too big to lay out on a breadboard.'); v = 'diagram'; }
    st.view = v;
    app.querySelectorAll('[data-v]').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    schemG.style.display = v === 'board' ? 'none' : ''; boardG.style.display = v === 'diagram' ? 'none' : '';
    $('.cx-build').hidden = v === 'diagram';
    userMoved = false; layoutKey = '';
  }
  app.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => setView(b.dataset.v)));
  let toastT = 0;
  function toast(s) { const t = $('.ws-toast'); t.textContent = s; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3500); }

  // ---------- fit + pan/zoom ----------
  const bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  comps.forEach((c) => c.pinXY.forEach(([x, y]) => { bb.x0 = Math.min(bb.x0, x, c.cx - G); bb.y0 = Math.min(bb.y0, y, c.cy - G * 1.2); bb.x1 = Math.max(bb.x1, x, c.cx + G); bb.y1 = Math.max(bb.y1, y, c.cy + G); }));
  let cam = { s: 1, x: 0, y: 0 }, userMoved = false, layoutKey = '';
  function fit(fr) {
    const fw = fr.r - fr.l, fh = fr.b - fr.t, pad = G, B = st.view !== 'diagram' && board ? board.box : null;
    let x0 = bb.x0, y0 = bb.y0, x1 = bb.x1, y1 = bb.y1;
    if (B && st.view === 'board') { ({ x0, y0, x1, y1 } = B); boardG.setAttribute('transform', ''); }
    else if (B) {
      // both: under each other or side by side, whichever comes out larger
      const w1 = bb.x1 - bb.x0, h1 = bb.y1 - bb.y0, w2 = B.x1 - B.x0, h2 = B.y1 - B.y0, gap = G;
      const sv = Math.min(1.5, Math.max(0.7, w1 / w2)), sh = Math.min(1.5, Math.max(0.7, h1 / h2));
      const kv = Math.min(fw / (Math.max(w1, w2 * sv) + pad * 2), fh / (h1 + gap + h2 * sv + pad * 2)), kh = Math.min(fw / (w1 + gap + w2 * sh + pad * 2), fh / (Math.max(h1, h2 * sh) + pad * 2));
      if (kv >= kh) { const cx = (bb.x0 + bb.x1) / 2, bx = cx - (w2 * sv) / 2, by = bb.y1 + gap; boardG.setAttribute('transform', `translate(${bx - B.x0 * sv} ${by - B.y0 * sv}) scale(${sv})`); x0 = Math.min(x0, bx); x1 = Math.max(x1, bx + w2 * sv); y1 = by + h2 * sv; }
      else { const cy = (bb.y0 + bb.y1) / 2, bx = bb.x1 + gap, by = cy - (h2 * sh) / 2; boardG.setAttribute('transform', `translate(${bx - B.x0 * sh} ${by - B.y0 * sh}) scale(${sh})`); y0 = Math.min(y0, by); y1 = Math.max(y1, by + h2 * sh); x1 = bx + w2 * sh; }
    }
    const s = Math.min(fw / (x1 - x0 + pad * 2), fh / (y1 - y0 + pad * 2), 1.8);
    cam = { s, x: (fr.l + fr.r) / 2 - ((x0 + x1) / 2) * s, y: (fr.t + fr.b) / 2 - ((y0 + y1) / 2) * s };
  }
  const applyCam = () => view.setAttribute('transform', `translate(${cam.x} ${cam.y}) scale(${cam.s})`);
  svg.addEventListener('wheel', (e) => { e.preventDefault(); const k = Math.exp(-e.deltaY * 0.0015); const r = svg.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top; cam.x = mx - (mx - cam.x) * k; cam.y = my - (my - cam.y) * k; cam.s *= k; userMoved = true; applyCam(); }, { passive: false });
  let drag = null;
  svg.addEventListener('pointerdown', (e) => { if (e.target.closest('.cx-part, .bb-part, .bb-wire')) return; drag = [e.clientX, e.clientY, cam.x, cam.y, false]; });
  addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; if (Math.hypot(dx, dy) > 4) { drag[4] = true; userMoved = true; } cam.x = drag[2] + dx; cam.y = drag[3] + dy; applyCam(); });
  addEventListener('pointerup', () => { if (drag && !drag[4]) clearPick(); drag = null; });

  // ---------- selection + info ----------
  const info = $('.ws-info');
  const named = comps.filter((c) => c.type !== 'ground');
  function partName(c) { return c.name || `${c.label || c.id} (${c.type})`; }
  function select(c, keep) {
    st.selected = keep ? c : st.selected === c ? null : c;
    comps.forEach((x) => x.g.classList.toggle('sel', x === st.selected));
    if (board) board.select(st.selected);
    info.hidden = !st.selected;
    if (!st.selected) return;
    $('.ws-info-name').textContent = partName(st.selected);
    $('.ws-info-text').textContent = st.selected.info || '';
    post({ type: 'part', name: partName(st.selected) });
    if (st.narrate) voice.say(`${partName(st.selected)}. ${st.selected.info || ''}`);
    if (!wide()) setDetails(true);
  }
  $('.ws-x').onclick = () => select(null);
  info.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { const i = named.indexOf(st.selected); select(named[mod(i + +b.dataset.p, named.length)], true); }));
  $('.ws-say').onclick = () => st.selected && voice.say(`${partName(st.selected)}. ${st.selected.info || ''}`);
  $('.ws-ask').onclick = () => st.selected && post({ type: 'ask', part: partName(st.selected), info: st.selected.info });
  function liveRows(c) {
    const I = sim.pinCurrents(c);
    const v = (k) => sim.nodeV(c.n[k]);
    const rows = [];
    if (c.n.length === 2) {
      const vd = v(0) - v(1), i = I[0];
      rows.push(['Voltage across', fmt(vd, 'V')], ['Current', fmt(Math.abs(i), 'A')], ['Power', fmt(Math.abs(vd * i), 'W')]);
      if (c.type === 'led') rows.push(['Light', Math.abs(i) > 0.5e-3 ? `on (${Math.min(100, Math.round((i / 0.02) * 100))}%)` : 'off']);
      if (c.type === 'capacitor') rows.push(['Charge', fmt(c.C * vd, 'C')]);
      if (c.type === 'switch' || c.type === 'pushbutton') rows.push(['State', c.closed ? 'closed' : 'open']);
    } else if (c.type === 'npn' || c.type === 'pnp') {
      const vbe = v(1) - v(2), vce = v(0) - v(2);
      rows.push(['Base current', fmt(Math.abs(I[1]), 'A')], ['Collector current', fmt(Math.abs(I[0]), 'A')], ['V base–emitter', fmt(vbe, 'V')], ['V collector–emitter', fmt(vce, 'V')],
        ['State', Math.abs(I[0]) < 1e-6 ? 'off' : Math.abs(vce) < 0.3 ? 'fully on (saturated)' : 'amplifying']);
    } else if (c.type === 'nmos') rows.push(['Gate voltage', fmt(v(1) - v(2), 'V')], ['Drain current', fmt(Math.abs(I[0]), 'A')], ['State', Math.abs(I[0]) < 1e-6 ? 'off' : 'on']);
    else if (c.type === 'opamp') rows.push(['In +', fmt(v(0), 'V')], ['In −', fmt(v(1), 'V')], ['Output', fmt(v(2), 'V')]);
    else if (c.type === 'timer555') rows.push(['Output', c.st.q ? 'high' : 'low'], ['Threshold', fmt(v(5), 'V')], ['Trigger', fmt(v(1), 'V')], ['Control', fmt(v(4), 'V')]);
    else if (c.type === 'counter') rows.push(['Count', `${c.st.n} (binary ${c.st.n.toString(2).padStart(4, '0')})`]);
    else if (c.type === 'dff') rows.push(['Q', c.st.q ? '1' : '0']);
    else if (c.type === 'relay') rows.push(['Coil current', fmt(Math.abs(I[0]), 'A')], ['Contact', c.st.on ? 'closed' : 'open']);
    else c.pins.forEach((p, k) => rows.push([`${PIN_NAMES[c.type]?.[k] || k} (${p})`, fmt(v(k), 'V')]));
    return rows;
  }

  // ---------- chapters (stages of the explanation) ----------
  const chList = $('.ws-chapters');
  chapters.forEach((c, i) => {
    const b = h('button', 'ws-chip', `<b style="--c:${c.color}"></b>${esc(c.name)}`);
    b.onclick = () => goChapter(i);
    chList.appendChild(b);
  });
  if (!chapters.length) $('.ws-left').classList.add('empty');
  function goChapter(i) {
    if (!chapters.length) return;
    i = mod(i, chapters.length);
    st.chapter = i;
    const c = chapters[i];
    [...chList.children].forEach((b, j) => b.classList.toggle('on', j === i));
    $('.ws-chapter-now').style.setProperty('--c', c.color);
    $('.ws-chapter-num').textContent = String(i + 1).padStart(2, '0');
    $('.ws-chapter-name').textContent = c.name;
    $('.ws-chapter-text').textContent = c.text || '';
    for (const [id, val] of Object.entries(c.set || {})) {
      const p = sim.byId(id); if (!p) continue;
      if (p.type === 'switch' || p.type === 'pushbutton') p.closed = !!val;
      else if (p.type === 'pot') p.pos = Math.min(1, Math.max(0, +val));
      ctlSync.forEach((f) => f());
    }
    st.focus = c.focus?.length ? new Set(c.focus) : null;
    comps.forEach((x) => x.g.classList.toggle('dim', !!st.focus && !st.focus.has(x.id) && x.type !== 'ground'));
    wiresG.classList.toggle('dim', !!st.focus);
    if (board) board.dim(st.focus);
    post({ type: 'chapter', index: i, name: c.name });
    if (st.narrate) voice.say(`${c.name}. ${c.text || ''}`, { onEnd: () => { if (st.narrate) setTimeout(() => st.narrate && st.chapter === i && i < chapters.length - 1 && goChapter(i + 1), 900); } });
  }

  // ---------- controls ----------
  const ctEl = $('.ws-controls');
  const ctlSync = [];
  for (const c of comps) {
    if (c.type === 'switch' || c.type === 'pushbutton') {
      const b = h('button', 'ws-btn cx-sw', '');
      const sync = () => { b.textContent = `${c.label || c.id}: ${c.type === 'pushbutton' ? (c.closed ? 'pressed' : 'hold to press') : c.closed ? 'on (closed)' : 'off (open)'}`; b.classList.toggle('on', c.closed); };
      if (c.type === 'switch') b.onclick = () => { c.closed = !c.closed; snd.ui.play('switch', { gain: 0.6 }); sync(); };
      else { b.onpointerdown = () => { c.closed = true; snd.ui.play('button', { gain: 0.6 }); sync(); }; b.onpointerup = b.onpointerleave = () => { if (c.closed) { c.closed = false; sync(); } }; }
      ctlSync.push(sync); sync(); ctEl.appendChild(b);
    }
    if (c.type === 'pot') {
      const row = h('label', 'ws-ctl', `<span>${esc(c.label || c.id)}${c.name ? ` · ${esc(c.name)}` : ''}</span><output></output><input type="range" min="0" max="1" step="0.005">`);
      const inp = row.querySelector('input'), out = row.querySelector('output');
      const sync = () => { inp.value = c.pos; out.textContent = `${Math.round(c.pos * 100)}%`; };
      inp.oninput = () => { c.pos = +inp.value; sync(); };
      ctlSync.push(sync); sync(); ctEl.appendChild(row);
    }
  }
  for (const k of def.controls || []) {
    const p = sim.byId(k.id); if (!p || !k.prop) continue;
    const row = h('label', 'ws-ctl', `<span>${esc(k.label || `${k.id} ${k.prop}`)}</span><output></output><input type="range">`);
    const inp = row.querySelector('input'), out = row.querySelector('output');
    const map = { value: p.type === 'resistor' || p.type === 'lamp' ? 'R' : p.type === 'capacitor' ? 'C' : p.type === 'inductor' ? 'L' : 'V', freq: 'freq', position: 'pos' };
    const key = map[k.prop] || k.prop;
    inp.min = parseValue(k.min, 0); inp.max = parseValue(k.max, 1); inp.step = (inp.max - inp.min) / 200; inp.value = p[key];
    const sync = () => (out.textContent = fmt(+inp.value, k.unit ?? (key === 'freq' ? 'Hz' : UNIT[p.type] || '')));
    inp.oninput = () => { p[key] = +inp.value; sync(); };
    sync(); ctEl.appendChild(row);
  }
  if (!ctEl.children.length) $('.cx-controls-wrap').hidden = true;

  // ---------- readouts, facts ----------
  const probes = (def.probes || []).filter((p) => p.node).map((p, i) => ({ ...p, color: p.color || ['#0e7490', '#dc2626', '#16a34a', '#a855f7'][i % 4], buf: [] }));
  const roEl = $('.ws-readouts');
  const ro = [];
  probes.forEach((p) => { const dd = h('dd'); roEl.append(h('dt', '', `<i class="cx-sw-dot" style="background:${p.color}"></i>${esc(p.label || p.node)}`), dd); ro.push(() => (dd.textContent = fmt(sim.voltage(p.node), 'V'))); });
  for (const r of def.readouts || []) {
    const c = sim.byId(r.of); if (!c) continue;
    const dd = h('dd'); roEl.append(h('dt', '', esc(r.label || r.of)), dd);
    ro.push(() => {
      const I = sim.pinCurrents(c), vd = sim.nodeV(c.n[0]) - sim.nodeV(c.n[1] ?? -1);
      const w = r.what || 'current';
      dd.textContent = w === 'voltage' ? fmt(vd, 'V') : w === 'power' ? fmt(Math.abs(vd * I[0]), 'W') : w === 'state' ? (c.st?.q != null ? (c.st.q ? 'high' : 'low') : c.closed != null ? (c.closed ? 'closed' : 'open') : Math.abs(I[0]) > 0.5e-3 ? 'on' : 'off') : w === 'count' ? String(c.st?.n ?? '') : fmt(Math.abs(I[0]), 'A');
    });
  }
  if (!ro.length) $('.ws-readouts-wrap').hidden = true;
  const fEl = $('.ws-facts');
  (def.facts || []).forEach((f) => fEl.append(h('dt', '', esc(f.label)), h('dd', '', esc(f.value))));
  if (!def.facts?.length) $('.ws-facts-wrap').hidden = true;

  // ---------- scope ----------
  const scope = $('.cx-scope'), sg = scope.getContext('2d');
  const scopeWin = parseValue(def.scope?.window, baseScale * 3);
  $('.cx-scope-win').textContent = `last ${fmt(scopeWin, 's')}`;
  $('.cx-legend').innerHTML = probes.map((p) => `<span><i style="background:${p.color}"></i>${esc(p.label || p.node)}</span>`).join('');
  if (!probes.length) $('.cx-scope-wrap').hidden = true;
  let vMax = Math.max(1, ...sim.live.filter((c) => ['battery', 'dc', 'ac', 'clock'].includes(c.type)).map((c) => Math.abs(c.V) + Math.abs(c.offset || 0)), sim.logicV);
  const vMin = sim.live.some((c) => c.type === 'ac' || (c.type === 'opamp' && c.lo < 0)) ? -vMax : 0;
  function drawScope() {
    const W = scope.width, H = scope.height, css = getComputedStyle(document.documentElement);
    sg.clearRect(0, 0, W, H);
    sg.strokeStyle = css.getPropertyValue('--line'); sg.lineWidth = 1;
    for (let i = 1; i < 4; i++) { sg.beginPath(); sg.moveTo(0, (H * i) / 4); sg.lineTo(W, (H * i) / 4); sg.stroke(); sg.beginPath(); sg.moveTo((W * i) / 4, 0); sg.lineTo((W * i) / 4, H); sg.stroke(); }
    const y = (v) => H - 6 - ((v - vMin) / (vMax - vMin || 1)) * (H - 12);
    sg.fillStyle = css.getPropertyValue('--ink3'); sg.font = '18px Consolas, monospace';
    sg.fillText(fmt(vMax, 'V'), 6, 20); sg.fillText(fmt(vMin, 'V'), 6, H - 8);
    const tNow = sim.t;
    for (const p of probes) {
      sg.strokeStyle = p.color; sg.lineWidth = 2.5; sg.beginPath();
      let first = true;
      for (const [tt, v] of p.buf) { const xx = W - ((tNow - tt) / scopeWin) * W; if (xx < 0) continue; if (first) { sg.moveTo(xx, y(v)); first = false; } else sg.lineTo(xx, y(v)); }
      sg.stroke();
    }
  }

  // ---------- transport ----------
  const playBtn = $('.ws-play');
  const setRunning = (b) => { st.running = b; playBtn.innerHTML = b ? ICON.pause : ICON.play; };
  const wide = () => innerWidth > 1000;
  function setDetails(b) { st.details = b; app.classList.toggle('details-open', b); $('.ws-details').classList.toggle('on', b); }
  app.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => action(b.dataset.k)));
  function action(k) {
    if (k === 'play') setRunning(!st.running);
    if (k === 'next') goChapter(st.chapter + 1);
    if (k === 'prev') goChapter(st.chapter - 1);
    if (k === 'restart') { sim.reset(); probes.forEach((p) => (p.buf = [])); setRunning(true); }
    if (k === 'details') setDetails(!st.details);
    if (k === 'quiz') openQuiz();
  }
  const speeds = [0.1, 0.25, 1, 2];
  const spEl = $('.ws-speeds');
  speeds.forEach((s) => {
    const b = h('button', s === st.speed ? 'on' : '', `${s}×`);
    b.onclick = () => { st.speed = s; [...spEl.children].forEach((x) => x.classList.toggle('on', x === b)); };
    spEl.appendChild(b);
  });
  const pill = (k) => app.querySelector(`[data-t="${k}"]`);
  async function toggle(k, v = !st[k]) {
    st[k] = v; pill(k).classList.toggle('on', v);
    if (k === 'labels') { textG.style.display = v ? '' : 'none'; boardG.classList.toggle('nolabels', !v); }
    if (k === 'sound') { await snd.setEnabled(v); if (v) showCredits(snd, $('.ws-right')); }
    if (k === 'narrate') { if (v) { voice.tour(chapters.map((c) => `${c.name}. ${c.text || ''}`), true); goChapter(Math.max(0, st.chapter)); } else voice.stop(); }
  }
  app.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => toggle(b.dataset.t)));
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    if (e.code === 'Space') { e.preventDefault(); action('play'); }
    if (e.code === 'ArrowRight' && e.target.type !== 'range') action('next');
    if (e.code === 'ArrowLeft' && e.target.type !== 'range') action('prev');
    if (e.key === 'Escape') clearPick();
  });

  // ---------- quiz ----------
  function openQuiz() {
    const q = $('.ws-quiz'); let i = 0, score = 0;
    const draw = () => {
      if (i >= def.quiz.length) { q.innerHTML = `<div class="ws-quiz-card"><div class="ws-sec">Quiz</div><h2>${score} / ${def.quiz.length}</h2><button class="ws-btn" data-q="close">Close</button></div>`; q.querySelector('[data-q=close]').onclick = () => (q.hidden = true); return; }
      const it = def.quiz[i];
      q.innerHTML = `<div class="ws-quiz-card"><div class="ws-sec">Question ${i + 1} of ${def.quiz.length} <button class="ws-x">×</button></div><h3>${esc(it.q)}</h3><div class="ws-opts"></div><p class="ws-why"></p></div>`;
      q.querySelector('.ws-x').onclick = () => (q.hidden = true);
      const opts = q.querySelector('.ws-opts');
      it.options.forEach((o, j) => {
        const b = h('button', 'ws-opt', esc(o));
        b.onclick = () => {
          if (opts.dataset.done) return; opts.dataset.done = 1;
          if (j === it.answer) score++;
          b.classList.add(j === it.answer ? 'right' : 'wrong'); opts.children[it.answer]?.classList.add('right');
          q.querySelector('.ws-why').textContent = it.why || '';
          const nx = h('button', 'ws-btn', i + 1 < def.quiz.length ? 'Next question' : 'See score'); nx.onclick = () => { i++; draw(); };
          q.querySelector('.ws-quiz-card').appendChild(nx);
        };
        opts.appendChild(b);
      });
    };
    q.hidden = false; draw();
  }

  addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.cmd === 'play') setRunning(true);
    if (m.cmd === 'pause') setRunning(false);
    if (m.cmd === 'chapter') goChapter(m.index ?? 0);
    if (m.cmd === 'narrate') toggle('narrate', !!m.on);
    if (m.cmd === 'thumb') sendThumb();
    if (m.cmd === 'hush') { if (m.on) voice.stop(); snd.hush(!!m.on); }
    if (m.cmd === 'view') setView(m.view);
    if (m.cmd === 'theme' && (m.theme === 'light' || m.theme === 'dark')) { theme = m.theme; applyTheme(theme); }
  });
  function sendThumb() {
    // render the schematic SVG into a small JPEG for the library
    try {
      const r = svg.getBoundingClientRect();
      const clone = svg.cloneNode(true);
      if (st.view === 'diagram') clone.querySelector('.cx-board').remove();
      clone.setAttribute('xmlns', NS); clone.setAttribute('width', r.width); clone.setAttribute('height', r.height);
      const css = [...document.styleSheets].map((s) => { try { return [...s.cssRules].map((x) => x.cssText).join('\n'); } catch { return ''; } }).join('\n');
      const vars = getComputedStyle(document.documentElement);
      const varCss = `:root{${['--ink', '--ink2', '--ink3', '--line', '--line2', '--acc', '--bg'].map((v) => `${v}:${vars.getPropertyValue(v)}`).join(';')}}`;
      const style = document.createElementNS(NS, 'style'); style.textContent = varCss + css; clone.prepend(style);
      const img = new Image();
      img.onload = () => {
        const w = 480, hh = Math.round((w * r.height) / r.width) || 300;
        const c = document.createElement('canvas'); c.width = w; c.height = hh;
        const g = c.getContext('2d'); g.fillStyle = theme === 'light' ? '#f3f2ec' : '#0b1220'; g.fillRect(0, 0, w, hh); g.drawImage(img, 0, 0, w, hh);
        post({ type: 'thumb', data: c.toDataURL('image/jpeg', 0.85) });
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
    } catch {}
  }

  // ---------- sounds that come from the circuit ----------
  const buzzers = sim.live.filter((c) => c.type === 'buzzer').map((c) => ({ c, h: snd.api.loop('buzz') }));
  const motors = sim.live.filter((c) => c.type === 'motor').map((c) => ({ c, h: snd.api.loop('motor') }));
  const relays = sim.live.filter((c) => c.type === 'relay');

  // ---------- loop ----------
  // At most 60 frames a second, and none at all while the circuit is paused and nobody touches it.
  let last = performance.now(), frames = 0, roT = 0, lag = false, due = 0, awakeTill = 0, looping = false;
  function wake(ms = 400) {
    awakeTill = Math.max(awakeTill, performance.now() + ms);
    if (!looping) { looping = true; last = performance.now(); requestAnimationFrame(loop); }
  }
  function loop(now) {
    if (now >= due - 2) { due = Math.max(due + 1000 / 60, now + 1000 / 120); frame(now); }
    if (st.running || now < awakeTill) requestAnimationFrame(loop);
    else { looping = false; snd.frame(false, 1); }
  }
  for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'wheel', 'keydown', 'input', 'click', 'message', 'focus', 'resize']) addEventListener(ev, () => wake(), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) snd.frame(false, 1); else wake(); });
  const sizes = new ResizeObserver(() => { layoutKey = ''; wake(); });
  ['.ws-stage', '.ws-head', '.ws-left', '.ws-right', '.ws-bar'].forEach((q) => sizes.observe($(q)));

  // soft glows as gradients: no blur filters, which are slow to redraw
  const defs = $('.cx-svg defs'), GLOWC = { red: '#ef4444', green: '#22c55e', yellow: '#eab308', blue: '#3b82f6', white: '#e5e7eb', orange: '#f97316', lamp: '#f5b301', buzzer: '#0e9aa7' };
  const glowFill = (k) => {
    const id = `glow-${k}`;
    if (!defs.querySelector(`#${id}`)) { const g = el('radialGradient', { id }, defs); [[0, 0.95], [0.45, 0.6], [1, 0]].forEach(([o, a]) => el('stop', { offset: o, 'stop-color': GLOWC[k] || GLOWC.red, 'stop-opacity': a }, g)); }
    return `url(#${id})`;
  };
  for (const c of sim.live) if (c.glow) c.glow.setAttribute('fill', glowFill(c.type === 'led' ? String(c.color || 'red').toLowerCase() : c.type));
  const colOf = (v) => {
    const k = Math.max(-1, Math.min(1, v / vMax));
    return k >= 0 ? `color-mix(in srgb, var(--vpos) ${Math.round(k * 25) * 4}%, var(--vzero))` : `color-mix(in srgb, var(--vneg) ${Math.round(-k * 25) * 4}%, var(--vzero))`;
  };
  function frame(now) {
    const dtr = Math.min(0.05, (now - last) / 1000); last = now;
    if (st.running) {
      const want = dtr * baseScale * st.speed;
      let steps = Math.round(want / dt);
      lag = steps > 1500;
      steps = Math.min(1500, Math.max(want > 0 ? 1 : 0, steps));
      const t0 = performance.now();
      for (let i = 0; i < steps; i++) {
        sim.step(dt);
        if (i % Math.max(1, Math.floor(steps / 8)) === 0) for (const p of probes) p.buf.push([sim.t, sim.voltage(p.node)]);
        if (performance.now() - t0 > 22) { lag = true; break; }
      }
      for (const p of probes) { p.buf.push([sim.t, sim.voltage(p.node)]); while (p.buf.length && p.buf[0][0] < sim.t - scopeWin) p.buf.shift(); }
    }
    // wires: colour by voltage, dots by current (tree flow from the pins' currents)
    const schem = st.view !== 'board';
    if (schem) for (const [ni, net] of nets) {
      const col = st.volts ? colOf(sim.nodeV(ni)) : '';
      const inj = net.pins.map((p) => -(sim.pinCurrents(p.c)[p.k] || 0));     // current flowing out of the part into the net
      const flow = inj.slice();
      for (let q = net.order.length - 1; q > 0; q--) { const j = net.order[q]; flow[net.parent[j]] += flow[j]; }
      for (const e of net.edges || []) { if (e.col !== col) e.path.style.stroke = e.col = col; moveDots(e, flow[e.from], dtr); }
    }
    if (schem) for (const p of through) {
      const I = sim.pinCurrents(p.comp)[0] || 0;
      moveDots(p, I, dtr);
    }
    if (st.view !== 'diagram' && board) { board.update(sim); for (const w of board.wires) moveDots(w, w.I, dtr); }
    // part visuals
    if (schem) for (const c of sim.live) {
      if (c.glow) {
        let k = 0;
        if (c.type === 'led') k = Math.min(1, Math.max(0, (sim.pinCurrents(c)[0] || 0) / 0.015));
        if (c.type === 'lamp') { const i = sim.pinCurrents(c)[0]; k = Math.min(1, (i * i * c.R) / c.rated); }
        if (c.type === 'buzzer') k = Math.min(1, Math.abs(sim.pinCurrents(c)[0]) / 0.03);
        const o = k.toFixed(2); if (c.gk !== o) c.glow.style.opacity = c.gk = o;
      }
      if (c.lever && (c.type === 'switch')) c.lever.setAttribute('d', c.closed ? 'M-12 0L12 0' : 'M-12 0L11-11');
      if (c.lever && c.type === 'pushbutton') c.lever.setAttribute('transform', c.closed ? 'translate(0 8)' : '');
      if (c.lever && c.type === 'relay') c.lever.setAttribute('d', c.st.on ? 'M30-20L50 20' : 'M30-20L50 0');
      if (c.spin) c.spin.setAttribute('transform', `rotate(${(((c.st.angle || 0) * 57.3) % 360).toFixed(1)})`);
      if (c.segs) { const I = sim.pinCurrents(c); c.segs.forEach((s, i) => s.classList.toggle('on', I[i] > 0.5e-3)); }
    }
    buzzers.forEach(({ c, h: hh }) => { const i = Math.abs(sim.pinCurrents(c)[0]); hh.set({ gain: Math.min(1, i / 0.02), pitch: 1 + Math.min(1, i / 0.05) * 0.3 }); });
    motors.forEach(({ c, h: hh }) => hh.set({ gain: Math.min(1, Math.abs(c.st.w) / 0.8), pitch: 0.5 + Math.min(1.5, Math.abs(c.st.w) / 1.2) }));
    relays.forEach((c) => { if (c.st.flipped !== c.st.heard) { c.st.heard = c.st.flipped; snd.api.play('relay', { gain: 0.7 }); } });
    snd.frame(st.running, 1);   // the parts sound the way they really do, even when the picture is slowed down

    // layout + framing (only when something changed size)
    if (!layoutKey) {
      layoutKey = 'ok';
      const W = innerWidth, H = innerHeight, isWide = W > 1000;
      app.classList.toggle('narrow', !isWide);
      const left = $('.ws-left'), right = $('.ws-right');
      const fr = {
        l: isWide && !left.classList.contains('empty') ? left.getBoundingClientRect().right + 16 : 16,
        r: isWide || st.details ? right.getBoundingClientRect().left - 16 : W - 16,
        t: $('.ws-head').getBoundingClientRect().bottom + 12,
        b: Math.min($('.ws-bar').getBoundingClientRect().top, !isWide && !left.classList.contains('empty') ? left.getBoundingClientRect().top : Infinity) - 12,
      };
      if (!userMoved) { fit(fr); applyCam(); }
    }

    roT += dtr;
    if (roT > 0.12) {
      roT = 0;
      ro.forEach((f) => f());
      if (st.selected) $('.cx-live').innerHTML = liveRows(st.selected).map(([a, b2]) => `<dt>${esc(a)}</dt><dd>${esc(b2)}</dd>`).join('');
      $('.cx-time b').textContent = `${sim.t < 10 ? sim.t.toFixed(3) : sim.t.toFixed(1)} s`;
      $('.cx-time small').textContent = lag ? 'simulated (slowed down)' : 'simulated';
      drawScope();
    }
    if (++frames === 40) { post({ type: 'ready', parts: named.length, chapters: chapters.length, title: document.title }); sendThumb(); }
  }
  if (chapters.length) goChapter(0);
  wake(1500);
  window.__workshop = { sim, st, def, goChapter, select, toggle, setRunning, setView };
}
