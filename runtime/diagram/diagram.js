// Workshop diagram page: runs diagram.js (a small simulation plus a drawing of each of its frames) as an animated explainer.
// The picture is a pure function of `pos` (frame number + how far into it), so playing, stepping and scrubbing are the same thing.
// Changing a control runs the simulation again and the old picture glides into the new one.

import { makeBoard, fitText, shapePath, route, bounds, solid, belongs, litBy, defaults, simulate, optionValue, optionLabel } from './board.js';
import { makeVoice } from '../voice.js';
import { realGlass } from '../glass.js';
import { post, showError, installErrorHandlers, h, esc, initialTheme, applyTheme } from '../common.js';

export async function boot(url = './diagram.js') {
  installErrorHandlers();
  try {
    const def = (await import(`${new URL(url, location.href).href}?v=${Date.now()}`)).default;
    run(def);
  } catch (e) { showError(String(e.stack || e)); }
}

const ICON = {
  prev: '<svg viewBox="0 0 16 16"><path d="M4 3v10M13 3 6 8l7 5z"/></svg>',
  next: '<svg viewBox="0 0 16 16"><path d="M12 3v10M3 3l7 5-7 5z"/></svg>',
  play: '<svg viewBox="0 0 16 16"><path d="M5 3l8 5-8 5z"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><path d="M5 3v10M11 3v10"/></svg>',
};
const COLORS = ['#3b82f6', '#f59e0b', '#ef4444', '#64748b', '#22c55e', '#a855f7'];
const DONE = 0.999;                                     // a frame that has finished moving
const NS = 'http://www.w3.org/2000/svg';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));

export function run(def) {
  installErrorHandlers();
  let theme = initialTheme();
  applyTheme(theme);
  document.title = String(def.title || 'Diagram').replace(/<[^>]+>/g, '');
  const stages = (def.stages || []).map((s, i) => ({ ...s, color: typeof s.color === 'string' ? s.color : COLORS[(s.color ?? i) % 6] }));
  // a challenge that is solved before anything was touched is none
  const atStart = (() => { try { const c = defaults(def), fr = simulate(def, c); return (t) => { try { return !!t.check({ ...c }, fr); } catch { return false; } }; } catch { return () => false; } })();
  const tasks = (def.tasks || []).filter((t) => t.ask && typeof t.check === 'function' && !atStart(t)).map((t) => ({ ...t, solved: false }));
  const pace = clamp(+def.pace || 1.6, 0.4, 6);           // seconds per frame at 1x

  document.body.classList.add('ws', 'ws-diagram');
  realGlass('.ws-bar, .ws-block, .ws-info, .ws-chip, .ws-toast, .ws-quiz-card, .dg-caption, #ws-error');
  const app = h('div', 'ws-app');
  app.innerHTML = `
    <div class="ws-stage"><svg class="dg-svg"><g class="dg-view"></g></svg></div>
    <header class="ws-head">
      <div class="ws-kicker">${esc(def.kicker || 'Workshop · idea')}</div>
      <h1>${def.title || 'Diagram'}</h1>
      ${def.subtitle ? `<p class="ws-sub">${def.subtitle}</p>` : ''}
    </header>
    <section class="dg-caption">
      <div class="dg-stage-now"><span class="ws-chapter-num"></span><div><div class="ws-chapter-name"></div><p class="ws-chapter-text"></p></div></div>
      <p class="dg-say" aria-live="polite"></p>
    </section>
    <aside class="ws-right">
      <div class="ws-info" hidden>
        <div class="ws-sec"><span>Part</span><button class="ws-x" aria-label="Close">×</button></div>
        <div class="ws-info-name"></div><p class="ws-info-text"></p>
        <div class="ws-info-btns"><button class="ws-btn ws-say">Explain aloud</button><button class="ws-btn ws-ask">Ask</button></div>
      </div>
      <div class="ws-block dg-controls-wrap"><div class="ws-sec"><span>What if</span><button class="dg-link" data-k="reset">Reset</button></div><div class="dg-presets"></div><div class="ws-controls"></div></div>
      <div class="ws-block ws-readouts-wrap"><div class="ws-sec">Right now</div><dl class="ws-readouts"></dl></div>
      <div class="ws-block dg-tasks-wrap"><div class="ws-sec"><span>Now you try</span><span class="dg-score"></span></div><div class="dg-tasks"></div></div>
      <div class="ws-block ws-facts-wrap"><div class="ws-sec">Facts</div><dl class="ws-facts"></dl></div>
      <div class="ws-block dg-simple-wrap"><div class="ws-sec">What is simplified</div><ul class="dg-simple"></ul></div>
    </aside>
    <footer class="ws-bar">
      <div class="ws-transport">
        <button class="ws-round" data-k="prev" title="One step back (left arrow)">${ICON.prev}</button>
        <button class="ws-round ws-play" data-k="play" title="Play / pause (Space)">${ICON.play}</button>
        <button class="ws-round" data-k="next" title="One step on (right arrow)">${ICON.next}</button>
      </div>
      <div class="ws-timeline" title="Drag to move through the steps"><div class="ws-bands"></div><div class="ws-head-mark"></div></div>
      <div class="dg-count"></div>
      <div class="ws-seg ws-speeds"></div>
      <div class="ws-tools">
        ${stages.length ? '<button class="ws-pill" data-k="narrate" title="Explain every stage aloud">Voice</button>' : ''}
        <button class="ws-pill ws-details" data-k="details">Details</button>
        ${def.quiz?.length ? '<button class="ws-btn" data-k="quiz">Quiz</button>' : ''}
      </div>
    </footer>
    <div class="ws-toast" hidden></div>
    <div class="ws-quiz" hidden></div>`;
  document.body.appendChild(app);
  const $ = (s) => app.querySelector(s);
  const svg = $('.dg-svg'), view = $('.dg-view');
  const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); parent?.appendChild(e); return e; };
  let toastT = 0;
  const toast = (t) => { const q = $('.ws-toast'); q.textContent = t; q.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (q.hidden = true), 5000); };
  const voice = makeVoice(post, toast);
  const st = { pos: 0, playing: false, until: 0, speed: 1, stage: -1, frame: -1, narrate: false, details: false, picked: '' };
  let controls = defaults(def), touched = false;

  // ---------- simulation ----------
  const board = makeBoard();
  let frames = [], drawn = [], box = [0, 0, 1, 1];
  let lit = [];                                          // per stage: the ids in focus
  let morph = null, shown = new Map();                   // the picture on screen, and the one it is gliding away from
  function compute() {
    frames = simulate(def, controls);
    if (frames.length > 1000) frames = frames.slice(0, 1000);
    drawn = frames.map((f) => board.frame(def, f, controls).items);
    box = [Infinity, Infinity, -Infinity, -Infinity];
    drawn.forEach((d) => bounds(d, box));
    // a focus on something that is never drawn would only dim the rest
    lit = stages.map((s) => (s.focus || []).filter((id) => drawn.some((d) => [...d.values()].some((q) => belongs(q, id)))));
    drawBands();
    fitted = '';
  }
  function change(patch, user = true) {
    const before = shown, i = Math.floor(st.pos);
    controls = { ...controls, ...patch };
    if (user) touched = true;
    compute();
    st.pos = Math.min(i, frames.length - 1) + (st.playing ? 0 : DONE);
    st.until = st.playing ? frames.length - 1 + DONE : st.pos;
    morph = { from: before, k: 0 };
    st.frame = -1;
    syncControls(); checkTasks(); wake();
  }

  // ---------- picture ----------
  const parts = new Map();                               // id -> svg elements, reused from frame to frame
  const LAYER = { area: 0, slot: 1, line: 1, plot: 1, link: 2, box: 3, bar: 3, text: 4, send: 5 };
  const layers = [0, 1, 2, 3, 4, 5].map(() => el('g', {}, view));
  const set = (e, k, v) => { if (e.at?.[k] === v) return; (e.at ||= {})[k] = v; e.setAttribute(k, v); };
  const write = (t, s) => { if (t.said !== s) { t.said = s; t.textContent = s; } };
  const r1 = (v) => Math.round(v * 10) / 10;

  function part(id, kind) {
    let p = parts.get(id);
    if (p && p.kind !== kind) { p.g.remove(); p = null; }
    if (p) return p;
    const g = el('g', { class: 'dg-item' }), inner = el('g', {}, g);
    p = { g, inner, kind, id, key: '' };
    if (kind === 'link') { p.path = el('path', { class: 'dg-link' }, inner); p.tip = el('path', { class: 'dg-tip' }, inner); p.tail = el('path', { class: 'dg-tip' }, inner); p.text = el('text', { class: 'dg-ltext' }, inner); }
    else if (kind === 'text') p.text = el('text', { class: 'dg-text' }, inner);
    else if (kind === 'plot') p.plot = el('g', {}, inner);
    else { p.shape = el('path', { class: 'dg-shape' }, inner); p.words = el('g', {}, inner); }
    layers[LAYER[kind]].appendChild(g);
    g.addEventListener('click', () => { if (!moved && p.s?.info) pick(p.s); });
    parts.set(id, p);
    return p;
  }

  function lines(g, text, sub, w, hh, k) {
    g.replaceChildren();
    const room = hh - (sub ? 17 : 0), f = fitText(text, w * k, room * 0.94), y0 = -(sub ? 8 : 0) - ((f.lines.length - 1) * f.size * 1.18) / 2;
    f.lines.forEach((l, i) => { const t = el('text', { class: 'dg-word', y: r1(y0 + i * f.size * 1.18), 'font-size': f.size }, g); t.textContent = l; });
    if (sub) { const q = fitText(sub, w * 0.94, 17, 13, 11), t = el('text', { class: 'dg-sub', y: r1(y0 + (f.lines.length - 1) * f.size * 1.18 + (f.lines.length ? f.size * 0.6 + 9 : 8)), 'font-size': q.size }, g); t.textContent = sub; }
  }

  function drawPlot(p, s) {
    const g = p.plot; g.replaceChildren();
    const L = -s.w / 2 + 40, R = s.w / 2 - 10, T = -s.h / 2 + 20, B = s.h / 2 - 32;
    const X = (v) => r1(L + ((v - s.xs[0]) / (s.xs[1] - s.xs[0])) * (R - L)), Y = (v) => r1(B - ((clamp(v, s.ys[0], s.ys[1]) - s.ys[0]) / (s.ys[1] - s.ys[0])) * (B - T));
    const word = (x, y, t, a = 'middle', cls = 'dg-tick') => { const e = el('text', { x, y, class: cls, 'text-anchor': a }, g); e.textContent = t; return e; };
    const short = (v) => (Math.abs(v) >= 1e4 || (v && Math.abs(v) < 0.01) ? v.toExponential(0) : String(+v.toPrecision(3)));
    el('path', { d: `M${L} ${T}V${B}H${R}`, class: 'dg-axis' }, g);
    for (const k of [0, 0.5, 1]) {
      const xv = s.xs[0] + k * (s.xs[1] - s.xs[0]), yv = s.ys[0] + k * (s.ys[1] - s.ys[0]);
      if (k) el('path', { d: `M${L} ${Y(yv)}H${R}`, class: 'dg-rule' }, g);
      word(X(xv), B + 15, short(xv)); word(L - 6, Y(yv) + 4, short(yv), 'end');
    }
    word((L + R) / 2, B + 29, s.xLabel, 'middle', 'dg-tick dg-name');
    word(L - 34, T - 8, s.yLabel, 'start', 'dg-tick dg-name');
    let nx = R;
    [...s.series].reverse().forEach((q) => { if (!q.name || s.series.length < 2) return; word(nx, T - 8, q.name, 'end', `dg-tick dg-name t-${q.tone}`); nx -= q.name.length * 7 + 14; });
    s.series.forEach((q) => { if (q.points.length) el('path', { d: `M${q.points.map((v) => `${X(v[0])} ${Y(v[1])}`).join('L')}`, class: `dg-curve t-${q.tone}${q.dashed ? ' dashed' : ''}` }, g); });
    if (s.mark) { el('path', { d: `M${X(s.mark[0])} ${B}V${Y(s.mark[1])}`, class: 'dg-rule' }, g); el('circle', { cx: X(s.mark[0]), cy: Y(s.mark[1]), r: 5.5, class: 'dg-mark' }, g); }
  }

  /** Puts one picture on the screen: `now` with every number already in between. go = how far the travellers are. */
  function paint(now, go, focus) {
    for (const [id, p] of parts) if (!now.has(id)) { p.g.remove(); parts.delete(id); }
    const find = (id) => { const s = now.get(id); return solid(s) ? s : null; };
    for (const s of now.values()) {
      const p = part(s.id, s.k);
      p.s = s;
      set(p.g, 'class', `dg-item k-${s.k} t-${s.tone || 'plain'}${s.state ? ` ${s.state}` : ''}${s.cell ? ' cell' : ''}${s.info ? ' has-info' : ''}${st.picked === s.id ? ' sel' : ''}${focus && !focus(s) ? ' dim' : ''}`);
      set(p.inner, 'opacity', r1(s.seen * 10) / 10);
      if (s.k === 'link' || s.k === 'send') {
        const r = route(s, find);
        p.g.style.display = r ? '' : 'none';
        if (!r) continue;
        if (s.k === 'link') {
          set(p.path, 'd', r.d); set(p.path, 'stroke-dasharray', s.dashed ? '6 6' : 'none');
          const tip = (e, a, b, on) => { const [x, y] = r.at(a), [u, v] = r.at(b), q = (Math.atan2(y - v, x - u) * 180) / Math.PI; set(e, 'd', on ? 'M0 0L-11-5.2L-8.5 0L-11 5.2Z' : ''); set(e, 'transform', `translate(${r1(x)} ${r1(y)}) rotate(${r1(q)})`); };
          tip(p.tip, 1, 0.93, !!s.arrow); tip(p.tail, 0, 0.07, s.arrow === 'both');
          const [x, y] = r.at(0.5);
          set(p.text, 'x', r1(x)); set(p.text, 'y', r1(y + 5)); write(p.text, s.text);
        } else {
          const [x, y] = r.at(go), w = Math.max(24, s.text.length * 8.6 + 14);
          set(p.inner, 'transform', `translate(${r1(x)} ${r1(y)})`);
          const key = `${s.text}`;
          if (p.key !== key) { p.key = key; p.shape.setAttribute('d', shapePath('pill', w, 24)); lines(p.words, s.text, '', w + 20, 40, 1); }
        }
        continue;
      }
      if (s.k === 'text') { set(p.text, 'x', r1(s.x)); set(p.text, 'y', r1(s.y + s.size * 0.35)); set(p.text, 'font-size', s.size); set(p.text, 'text-anchor', s.align); write(p.text, s.text); continue; }
      set(p.inner, 'transform', `translate(${r1(s.x)} ${r1(s.y)})`);
      if (s.k === 'plot') { if (p.src !== s.src) { p.src = s.src; drawPlot(p, s); } continue; }
      const w = r1(s.w), hh = r1(s.h), key = `${s.k}|${s.shape}|${w}|${hh}|${s.text}|${s.sub}|${s.label}`;
      if (p.key !== key) {
        p.key = key;
        p.shape.setAttribute('d', s.k === 'line' ? `M${-w / 2} 0H${w / 2}` : shapePath(s.shape || 'box', w, hh));
        if (s.k === 'box') lines(p.words, s.text, s.sub, w, hh, s.shape === 'circle' ? 0.74 : s.shape === 'diamond' ? 0.55 : 0.9);
        if (s.k === 'area') { p.words.replaceChildren(); const t = el('text', { class: 'dg-atext', x: -w / 2 + 11, y: -hh / 2 + 19 }, p.words); t.textContent = s.text; }
        if (s.k === 'bar') { p.words.replaceChildren(); const t = el('text', { class: 'dg-word', y: -hh / 2 - 11, 'font-size': 14 }, p.words); t.textContent = s.text; const q = el('text', { class: 'dg-sub', y: hh / 2 + 15, 'font-size': 13 }, p.words); q.textContent = s.label; }
      }
      const heat = s.heat ? r1(s.heat * 100) : 0;
      if (p.heat !== heat) { p.heat = heat; p.shape.style.setProperty('--heat', `${heat * 0.75}%`); }
    }
  }

  const GLIDE = ['x', 'y', 'w', 'h', 'heat', 'bend', 'size'];
  /** Between two pictures: shared ids glide, new ones appear in the second half, old ones leave in the first. */
  function blend(a, b, k) {
    const e = ease(k), out = new Map();
    for (const [id, s] of b) {
      const o = a?.get(id), n = { ...s, src: s, seen: 1 };
      if (o && o.k === s.k) { for (const g of GLIDE) if (typeof s[g] === 'number' && typeof o[g] === 'number') n[g] = o[g] + (s[g] - o[g]) * e; n.seen = (o.seen ?? 1) + (1 - (o.seen ?? 1)) * e; }
      else n.seen = a ? clamp(k * 2 - 0.8, 0, 1) : 1;
      out.set(id, n);
    }
    if (a && k < 0.5) for (const [id, o] of a) if (!out.has(id) && o.k !== 'send') out.set(id, { ...o, src: o.src || o, seen: (o.seen ?? 1) * (1 - k * 2) });
    return out;
  }

  // ---------- one drawing of the present position ----------
  const readouts = (def.readouts || []).map((r) => { const dd = h('dd'); $('.ws-readouts').append(h('dt', '', esc(r.label)), dd); return { r, dd }; });
  function render() {
    const i = clamp(Math.floor(st.pos), 0, frames.length - 1), p = clamp(st.pos - i, 0, 1), f = frames[i];
    const s = stages[f.stage];
    const focus = lit[f.stage]?.length ? (q) => lit[f.stage].some((id) => litBy(q, id, now)) || q.state === 'on' || q.k === 'send' || q.id === st.picked : null;
    let now = blend(i ? drawn[i - 1] : null, drawn[i], p / 0.5);
    if (morph) { now = blend(morph.from, now, morph.k); if (morph.k >= 1) morph = null; }
    shown = now;
    paint(now, ease(clamp((p - 0.15) / 0.7, 0, 1)), focus);
    $('.ws-head-mark').style.left = `${(100 * (i + p)) / frames.length}%`;
    if (st.frame !== i) {
      st.frame = i;
      $('.dg-say').textContent = f.say || '';
      $('.dg-count').textContent = `step ${i + 1} of ${frames.length}`;
      for (const { r, dd } of readouts) { let v; try { v = r.value(f, controls, frames); } catch { v = '—'; } const o = v !== null && typeof v === 'object'; dd.textContent = o ? v.text : v; dd.className = o ? { on: 'cool', hot: 'hot', good: 'good' }[v.cls] || '' : ''; }
      if (f.stage !== st.stage) showStage(f.stage);
    }
  }

  // ---------- stages ----------
  function showStage(k) {
    st.stage = k;
    const s = stages[k];
    if (!s) return;
    $('.dg-caption').style.setProperty('--c', s.color);
    $('.ws-chapter-num').textContent = String(k + 1).padStart(2, '0');
    $('.ws-chapter-name').textContent = s.name;
    $('.ws-chapter-text').textContent = s.text || '';
    post({ type: 'chapter', index: k, name: s.name });
  }
  const startOf = (k) => frames.findIndex((f) => f.stage === k);
  const runEnd = (i) => { const k = frames[i].stage; while (i + 1 < frames.length && frames[i + 1].stage === k) i++; return i; };
  function goStage(k) {
    const i = startOf(k);
    if (i < 0) { toast(`"${stages[k]?.name}" does not happen with these settings.`); return false; }
    st.pos = i; st.until = runEnd(i) + DONE; setPlaying(true);
    return true;
  }
  // the tour: every stage is shown and told once; the next one starts when both the picture and the voice are done
  const tell = { turn: 0, seen: false, said: false };
  function tourStage(k) {
    while (k < stages.length && startOf(k) < 0) k++;
    if (k >= stages.length) { setNarrate(false); return; }
    const my = ++tell.turn;
    tell.seen = tell.said = false; tell.stage = k;
    goStage(k);
    voice.say(`${stages[k].name}. ${stages[k].text || ''}`, { onEnd: () => { if (my === tell.turn) { tell.said = true; tourOn(); } } });
  }
  function tourOn() { if (st.narrate && tell.seen && tell.said) { const my = tell.turn; setTimeout(() => { if (st.narrate && my === tell.turn) tourStage(tell.stage + 1); }, 700); } }
  function setNarrate(b) {
    st.narrate = b;
    app.querySelector('[data-k=narrate]')?.classList.toggle('on', b);
    tell.turn++;
    if (b) { voice.tour(stages.map((s) => `${s.name}. ${s.text || ''}`), true); tourStage(Math.max(0, st.stage)); } else voice.stop();
  }

  // ---------- transport ----------
  const playBtn = $('.ws-play');
  function setPlaying(b) { st.playing = b; playBtn.innerHTML = b ? ICON.pause : ICON.play; wake(); }
  const free = () => { if (st.narrate) setNarrate(false); };      // the user takes over from the tour
  function play() {
    free();
    if (st.playing) return setPlaying(false);
    if (st.pos >= frames.length - 0.01) st.pos = 0;
    st.until = frames.length - 1 + DONE; setPlaying(true);
  }
  function step(d) {
    free();
    const i = Math.floor(st.pos);
    if (d > 0) { if (i + 1 >= frames.length) return; st.pos = i + 1; st.until = i + 1 + DONE; setPlaying(true); }
    else { st.pos = Math.max(0, i - 1) + DONE; setPlaying(false); }
  }
  const tl = $('.ws-timeline');
  const seek = (e) => { const r = tl.getBoundingClientRect(); st.pos = clamp(((e.clientX - r.left) / r.width) * frames.length, 0, frames.length - 1 + DONE); setPlaying(false); };
  tl.addEventListener('pointerdown', (e) => { free(); tl.setPointerCapture(e.pointerId); seek(e); });
  tl.addEventListener('pointermove', (e) => { if (tl.hasPointerCapture(e.pointerId)) seek(e); });
  function drawBands() {
    const b = $('.ws-bands'); b.replaceChildren();
    for (let i = 0; i < frames.length;) {
      const e = runEnd(i), d = h('div', 'ws-band');
      d.style.cssText = `left:${(100 * i) / frames.length}%;width:${(100 * (e + 1 - i)) / frames.length}%;background:${stages[frames[i].stage]?.color || '#64748b'}`;
      b.appendChild(d); i = e + 1;
    }
  }
  [0.5, 1, 2].forEach((s) => { const b = h('button', s === 1 ? 'on' : '', `${s}×`); b.onclick = () => { st.speed = s; [...$('.ws-speeds').children].forEach((x) => x.classList.toggle('on', x === b)); }; $('.ws-speeds').appendChild(b); });
  const actions = {
    play, next: () => step(1), prev: () => step(-1), quiz: openQuiz,
    narrate: () => setNarrate(!st.narrate),
    details() { st.details = !st.details; app.classList.toggle('details-open', st.details); $('.ws-details').classList.toggle('on', st.details); },
    reset: () => change(defaults(def)),
  };
  app.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => actions[b.dataset.k]()));
  addEventListener('keydown', (e) => {
    const typing = e.target.tagName === 'INPUT';
    if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); play(); }
    if (e.code === 'ArrowRight' && !typing) step(1);
    if (e.code === 'ArrowLeft' && !typing) step(-1);
    if (e.key === 'Escape') { $('.ws-quiz').hidden = true; pick(null); }
  });

  // ---------- controls: every change runs the simulation again ----------
  const syncs = [];
  // a label may depend on the other settings; one that fails must not take the page down
  const labelOf = (c) => { try { if (c.format) return String(c.format(controls[c.key], controls)); } catch (e) { console.warn(`label of ${c.key}:`, e); } return `${controls[c.key]}${c.unit ? ` ${c.unit}` : ''}`; };
  const syncControls = () => syncs.forEach((f) => f());
  for (const c of def.controls || []) {
    if (c.options) {
      const row = h('div', 'ws-ctl dg-choice', `<span>${esc(c.label)}</span><div class="ws-seg"></div>${c.hint ? `<small>${esc(c.hint)}</small>` : ''}`);
      c.options.forEach((o) => { const b = h('button', '', esc(optionLabel(o))); b.onclick = () => { free(); change({ [c.key]: optionValue(o) }); }; syncs.push(() => b.classList.toggle('on', controls[c.key] === optionValue(o))); row.querySelector('.ws-seg').appendChild(b); });
      $('.ws-controls').appendChild(row);
      continue;
    }
    const row = h('label', 'ws-ctl', `<span>${esc(c.label)}</span><output></output><input type="range">${c.hint ? `<small>${esc(c.hint)}</small>` : ''}`);
    const inp = row.querySelector('input'), out = row.querySelector('output');
    inp.min = c.min; inp.max = c.max; inp.step = c.step || (c.max - c.min) / 100;
    inp.oninput = () => { free(); change({ [c.key]: +inp.value }); };
    syncs.push(() => { inp.value = controls[c.key]; out.textContent = labelOf(c); });
    $('.ws-controls').appendChild(row);
  }
  (def.presets || []).forEach((p) => {
    const b = h('button', 'ws-pill', esc(p.name));
    b.onclick = () => { free(); change({ ...defaults(def), ...p.set }); };
    syncs.push(() => b.classList.toggle('on', Object.entries({ ...defaults(def), ...p.set }).every(([k, v]) => controls[k] === v)));
    $('.dg-presets').appendChild(b);
  });

  // ---------- challenges: solved with the controls, judged by the simulation ----------
  tasks.forEach((t) => {
    t.el = h('div', 'dg-task', `<i></i><div><p>${esc(t.ask)}</p><small></small>${t.hint ? '<button class="dg-link">Hint</button>' : ''}</div>`);
    const b = t.el.querySelector('button');
    if (b) b.onclick = () => { t.el.querySelector('small').textContent = t.hint; b.remove(); };
    $('.dg-tasks').appendChild(t.el);
  });
  function checkTasks() {
    if (!touched) return;
    for (const t of tasks) {
      if (t.solved) continue;
      try { t.solved = !!t.check({ ...controls }, frames); } catch { t.solved = false; }
      if (t.solved) { t.el.classList.add('done'); t.el.querySelector('small').textContent = t.why || 'That is it.'; t.el.querySelector('button')?.remove(); }
    }
    score();
  }
  const score = () => ($('.dg-score').textContent = `${tasks.filter((t) => t.solved).length} of ${tasks.length}`);
  score();

  (def.facts || []).forEach((f) => $('.ws-facts').append(h('dt', '', esc(f.label)), h('dd', '', esc(f.value))));
  (def.simplified || []).forEach((t) => $('.dg-simple').append(h('li', '', esc(t))));
  for (const [sel, n] of [['.dg-controls-wrap', def.controls], ['.ws-readouts-wrap', def.readouts], ['.dg-tasks-wrap', tasks], ['.ws-facts-wrap', def.facts], ['.dg-simple-wrap', def.simplified]]) if (!n?.length) $(sel).hidden = true;

  // ---------- click a part ----------
  function pick(s) {
    st.picked = s?.id || '';
    const q = $('.ws-info');
    q.hidden = !s;
    if (s) {
      q.querySelector('.ws-info-name').textContent = s.name || s.text || s.id;
      q.querySelector('.ws-info-text').textContent = s.info;
      if (!st.details && getComputedStyle($('.ws-right')).display === 'none') actions.details();
      $('.ws-right').scrollTop = 0;
    }
    wake();
  }
  $('.ws-info .ws-x').onclick = () => pick(null);
  $('.ws-say').onclick = () => { free(); voice.say(`${$('.ws-info-name').textContent}. ${$('.ws-info-text').textContent}`); };
  $('.ws-ask').onclick = () => post({ type: 'ask', part: $('.ws-info-name').textContent });

  // ---------- quiz ----------
  function openQuiz() {
    const q = $('.ws-quiz'), list = def.quiz; let i = 0, right = 0;
    const close = () => (q.hidden = true);
    const draw = () => {
      if (i >= list.length) { q.innerHTML = `<div class="ws-quiz-card"><div class="ws-sec">Quiz</div><h2>${right} / ${list.length}</h2><button class="ws-btn">Close</button></div>`; q.querySelector('button').onclick = close; return; }
      const it = list[i];
      q.innerHTML = `<div class="ws-quiz-card"><div class="ws-sec">Question ${i + 1} of ${list.length} <button class="ws-x">×</button></div><h3>${esc(it.q)}</h3><div class="ws-opts"></div><p class="ws-why"></p></div>`;
      q.querySelector('.ws-x').onclick = close;
      const opts = q.querySelector('.ws-opts'); let done = false;
      it.options.forEach((o, j) => {
        const b = h('button', 'ws-opt', esc(o));
        b.onclick = () => {
          if (done) return; done = true;
          if (j === it.answer) right++;
          b.classList.add(j === it.answer ? 'right' : 'wrong'); opts.children[it.answer].classList.add('right');
          q.querySelector('.ws-why').textContent = it.why || '';
          const nx = h('button', 'ws-btn', i + 1 < list.length ? 'Next question' : 'See score'); nx.onclick = () => { i++; draw(); };
          q.querySelector('.ws-quiz-card').appendChild(nx);
        };
        opts.appendChild(b);
      });
    };
    q.hidden = false; draw();
  }

  // ---------- camera: everything in view, wheel to zoom, drag to move, double click to go back ----------
  let fitted = '', cam = { x: 0, y: 0, k: 1 }, userCam = false, drag = null, moved = false;
  const applyCam = () => view.setAttribute('transform', `translate(${cam.x.toFixed(1)} ${cam.y.toFixed(1)}) scale(${cam.k.toFixed(4)})`);
  function fit() {
    const key = `${innerWidth}x${innerHeight}`;
    if (fitted === key) return;
    fitted = key;
    const rect = (s) => $(s).getBoundingClientRect(), right = rect('.ws-right'), cap = $('.dg-caption');
    const l = 24, r = right.width ? right.left - 22 : innerWidth - 24;
    cap.style.width = `${r - l}px`;
    if (userCam) return;
    const t = rect('.ws-head').bottom + 16, b = cap.getBoundingClientRect().top - 18;
    const w = Math.max(1, box[2] - box[0]), hh = Math.max(1, box[3] - box[1]);
    cam.k = Math.min(1.7, (r - l) / w, Math.max(80, b - t) / hh);
    cam.x = (l + r) / 2 - ((box[0] + box[2]) / 2) * cam.k; cam.y = (t + b) / 2 - ((box[1] + box[3]) / 2) * cam.k;
    applyCam();
  }
  svg.addEventListener('wheel', (e) => { e.preventDefault(); const k = clamp(cam.k * Math.exp(-e.deltaY * 0.0012), 0.2, 6), q = k / cam.k; cam = { k, x: e.clientX - (e.clientX - cam.x) * q, y: e.clientY - (e.clientY - cam.y) * q }; userCam = true; applyCam(); }, { passive: false });
  svg.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY, cam.x, cam.y]; moved = false; });
  addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; if (!moved && Math.hypot(dx, dy) < 4) return; moved = userCam = true; cam.x = drag[2] + dx; cam.y = drag[3] + dy; applyCam(); });
  addEventListener('pointerup', () => (drag = null));
  svg.addEventListener('dblclick', () => { userCam = false; fitted = ''; wake(); });

  // ---------- loop: at most 60 frames a second, and none while nothing moves ----------
  let last = 0, due = 0, looping = false, sent = false;
  function wake() { if (!looping) { looping = true; last = performance.now(); due = 0; requestAnimationFrame(loop); } }
  function loop(now) {
    if (now >= due - 2) {
      due = Math.max(due + 1000 / 60, now + 1000 / 120);
      const dt = clamp((now - last) / 1000, 0, 0.1); last = now;
      if (st.playing) {
        st.pos += (dt * st.speed) / pace;
        if (st.pos >= st.until) { st.pos = st.until; setPlaying(false); if (st.narrate) { tell.seen = true; tourOn(); } }
      }
      if (morph) morph.k = Math.min(1, morph.k + dt / 0.4);
      fit(); render();
    }
    if (st.playing || morph) requestAnimationFrame(loop); else looping = false;
  }
  new ResizeObserver(() => { fitted = ''; wake(); }).observe($('.dg-caption'));
  addEventListener('resize', () => { fitted = ''; wake(); });
  document.fonts?.ready.then(() => { fitted = ''; wake(); });

  addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.cmd === 'play' && !st.playing) play();
    if (m.cmd === 'pause') setPlaying(false);
    if (m.cmd === 'chapter') goStage(m.index ?? 0);
    if (m.cmd === 'narrate') setNarrate(!!m.on);
    if (m.cmd === 'thumb') sendThumb();
    if (m.cmd === 'hush' && m.on) { if (st.narrate) setNarrate(false); else voice.stop(); }
    if (m.cmd === 'theme' && (m.theme === 'light' || m.theme === 'dark')) { theme = m.theme; applyTheme(theme); }
  });
  /** A small JPEG for the library: the diagram alone, with the styles it needs written into it. */
  function sendThumb() {
    try {
      const w = 480, hh = 300, pad = 14, bw = box[2] - box[0], bh = box[3] - box[1], k = Math.min((w - 2 * pad) / bw, (hh - 2 * pad) / bh);
      const css = getComputedStyle(document.documentElement);
      const vars = ['--ink', '--ink2', '--ink3', '--line', '--line2', '--acc', '--bg', '--card', '--sans', ...['blue', 'amber', 'red', 'green', 'purple', 'grey'].map((t) => `--t-${t}`)].map((v) => `${v}:${css.getPropertyValue(v)}`).join(';');
      const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).map((r) => r.cssText).filter((r) => /\.dg-(item|shape|word|sub|text|atext|ltext|link|tip|axis|rule|tick|curve|mark)|\.t-/.test(r)).join('\n');
      // the fullest frame says most about the diagram
      const full = drawn.reduce((a, b) => (b.size > a.size ? b : a));
      paint(new Map([...full].map(([id, q]) => [id, { ...q, src: q, seen: 1 }])), 0.5, null);
      const picture = layers.map((g) => new XMLSerializer().serializeToString(g)).join('');
      render();
      const src = `<svg xmlns="${NS}" width="${w}" height="${hh}"><style>:root{${vars}}\n${rules.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</style><g transform="translate(${w / 2 - (k * (box[0] + box[2])) / 2} ${hh / 2 - (k * (box[1] + box[3])) / 2}) scale(${k})">${picture}</g></svg>`;
      const img = new Image();
      img.onload = () => { const c = document.createElement('canvas'); c.width = w; c.height = hh; const g = c.getContext('2d'); g.fillStyle = css.getPropertyValue('--bg'); g.fillRect(0, 0, w, hh); g.drawImage(img, 0, 0); post({ type: 'thumb', data: (window.__thumb = c.toDataURL('image/jpeg', 0.88)) }); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src);
    } catch {}
  }

  // ---------- start ----------
  compute(); syncControls();
  st.until = frames.length - 1 + DONE;
  setPlaying(true);
  setTimeout(() => { if (sent) return; sent = true; post({ type: 'ready', parts: parts.size, chapters: stages.length, title: document.title }); sendThumb(); }, 900);
  window.__workshop = { st, def, get frames() { return frames; }, get drawn() { return drawn; }, get box() { return box; }, get controls() { return controls; }, change, goStage, step, render, sendThumb, setPlaying };
}
