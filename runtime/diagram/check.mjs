// Headless check of a Workshop diagram: runs the simulation for many settings, draws every frame with the real kit and
// looks for what a reader would trip over (overlaps, cut-off text, dead controls, tasks nobody can solve).
//   node <runtime>/diagram/check.mjs diagram.js [--story]
// --story also prints what the user reads at every step, for the reviewer (engine.rs) who judges whether it is true.
// Prints "CHECK OK" or the problems, exit code 1 on failure. The work runs in a thread, so an endless loop is caught.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { makeBoard, fitText, belongs, bounds, inWay, defaults, simulate, optionValue } from './board.js';

const LIMIT = 20000;
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
if (isMainThread) {
  const finish = ({ problems, warn = [], info, story }) => {
    if (info) console.log(info);
    if (story && !problems.length && process.argv.includes('--story')) console.log(`STORY\n${story}\nEND OF STORY`);
    warn.forEach((w) => console.log(`warning: ${w}`));
    if (problems.length) console.log('CHECK FAILED\n' + problems.slice(0, 25).map((p) => `- ${p}`).join('\n')); else console.log('CHECK OK');
    process.exit(problems.length ? 1 : 0);
  };
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: resolve(process.argv[2] || 'diagram.js') });
  const t = setTimeout(() => finish({ problems: [`simulate() or draw() did not finish within ${LIMIT / 1000} seconds: there is an endless loop, or far too much work`] }), LIMIT);
  w.on('message', (m) => { clearTimeout(t); finish(m); });
  w.on('error', (e) => { clearTimeout(t); finish({ problems: [`diagram.js crashed: ${e?.stack || e}`] }); });
} else {
  const problems = [], warn = [];
  const once = new Set();
  const bad = (m, key = m) => { if (!once.has(key)) { once.add(key); problems.push(m); } };
  let info = '', story = '';
  try { info = await check(workerData); } catch (e) { bad(`error: ${e?.stack || e}`); }
  parentPort.postMessage({ problems, warn, info, story });

  async function check(file) {
    let def;
    try { def = (await import(pathToFileURL(file).href)).default; } catch (e) { bad(`diagram.js does not load: ${e.stack || e}`); return ''; }
    if (!def || typeof def !== 'object') { bad('diagram.js must `export default { ... }`'); return ''; }
    if (!def.title) bad('missing title');
    for (const k of ['simulate', 'draw']) if (typeof def[k] !== 'function') bad(`missing ${k}()`);
    const list = (k) => { if (def[k] != null && !Array.isArray(def[k])) { bad(`${k} must be an array`); return []; } return def[k] || []; };
    const stages = list('stages'), controls = list('controls'), tasks = list('tasks');
    if (stages.length < 2) bad('give 3 to 6 stages');
    stages.forEach((s, i) => { if (!s.name || !s.text) bad(`stage ${i} needs a name and text`); });
    controls.forEach((c, i) => {
      if (!c.key || !c.label) bad(`control ${i} needs key and label`);
      if (c.options ? !(Array.isArray(c.options) && c.options.length > 1) : !(c.max > c.min)) bad(`control ${c.key || i} needs min < max, or at least two options`);
      if (c.options && c.value != null && !c.options.some((o) => optionValue(o) === c.value)) bad(`control ${c.key}: its value is not one of its options`);
    });
    if (!controls.length) bad('give at least one control that changes what happens');
    list('quiz').forEach((q, i) => { if (!Array.isArray(q.options) || !(q.answer >= 0 && q.answer < q.options.length)) bad(`quiz ${i}: answer must index options`); });
    list('presets').forEach((p, i) => { if (!p.name || !p.set) bad(`preset ${i} needs name and set`); for (const k in p.set || {}) if (!controls.some((c) => c.key === k)) bad(`preset ${p.name}: there is no control "${k}"`); });
    if (problems.length) return '';

    const values = (c, n) => {
      if (c.options) return c.options.map(optionValue);
      const step = c.step || (c.max - c.min) / 20, count = Math.round((c.max - c.min) / step) + 1, take = Math.min(n, count);
      return [...new Set(Array.from({ length: take }, (_, i) => +(c.min + Math.round((i * (count - 1)) / Math.max(1, take - 1)) * step).toFixed(6)))];
    };
    const base = defaults(def), board = makeBoard();
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    /** Runs one setting: simulation, drawing, readouts. Returns a fingerprint of everything the user would see. */
    function run(c, where, all) {
      for (const k of controls) if (k.format != null && !k.options) {
        try { const t = k.format(c[k.key], { ...c }); if (t == null || /NaN|undefined|Infinity|\[object/.test(String(t))) bad(`the label of control ${k.key} shows "${t}" with ${where}`, `label ${k.key}`); }
        catch (e) { bad(`format() of control ${k.key} fails with ${where}: ${e.message}. It gets (value, c), c = all settings`, `label ${k.key}`); }
      }
      let frames;
      try { frames = simulate(def, c); } catch (e) { bad(`simulate() fails with ${where}: ${e.stack || e}`, `sim ${e.message}`); return null; }
      if (frames.length > 400) bad(`${frames.length} frames with ${where}: keep it under 400, best 8 to 40`, 'long');
      const box = [Infinity, Infinity, -Infinity, -Infinity], seen = [], every = all ? 1 : Math.max(1, Math.floor(frames.length / 40));
      for (let i = 0; i < frames.length && i < 2000; i += every) {
        const f = frames[i], at = `frame ${i} with ${where}`;
        if (!f || typeof f !== 'object') { bad(`${at} is not an object`, 'frame'); continue; }
        if (!Number.isInteger(f.stage) || !stages[f.stage]) bad(`${at}: stage must be a number from 0 to ${stages.length - 1} (got ${f.stage})`, 'stage');
        if (String(f.say ?? '').length > 150) bad(`${at}: "say" is longer than 150 letters`, 'say');
        let d;
        try { d = board.frame(def, f, c); } catch (e) { bad(`draw() fails at ${at}: ${e.stack || e}`, `draw ${e.message}`); return null; }
        d.problems.forEach((p) => bad(`${at}: ${p}`, p.replace(/ Drawn are:.*/, '').replace(/\d+/g, '#')));
        look(d.items, at);
        bounds(d.items, box);
        const ro = (def.readouts || []).map((r) => { try { const v = r.value(f, c, frames); const t = v && typeof v === 'object' ? v.text : v; if (t == null || /NaN|undefined|Infinity/.test(String(t))) bad(`readout "${r.label}" shows "${t}" at ${at}`, `ro ${r.label}`); return t; } catch (e) { bad(`readout "${r.label}" fails at ${at}: ${e.message}`, `ro ${r.label}`); return ''; } });
        seen.push([[...d.items.values()], ro, f.say]);
      }
      // the page fits everything that is ever drawn into the window, wherever it starts: only the size counts
      const [l, t, r, b] = box.map(Math.round);
      if (r - l > 1060 || b - t > 600) bad(`with ${where} the drawing reaches from x ${l} to ${r} and from y ${t} to ${b}, all steps together: keep it within about 900 x 480, or the text gets too small to read (x and y are the CENTRE of a shape, not its corner)`, 'size');
      return { frames, print: JSON.stringify([frames.length, seen]) };
    }

    /** What the picture looks like: text that does not fit, boxes on top of each other. */
    function look(items, at) {
      const boxes = [], kind = (id) => id.replace(/\d+/g, '#');
      for (const s of items.values()) {
        if (/NaN|undefined|\[object/.test(`${s.text ?? ''}${s.sub ?? ''}`)) bad(`${at}: ${s.id} shows "${s.text} ${s.sub ?? ''}"`, `txt ${s.id}`);
        if (s.k === 'box') {
          const k = s.shape === 'circle' ? 0.74 : s.shape === 'diamond' ? 0.55 : 0.9;
          const t = fitText(s.text, s.w * k, (s.h - (s.sub ? 17 : 0)) * 0.94), sub = s.sub ? fitText(s.sub, s.w * 0.94, 17, 13, 11) : null;
          if (t.over) bad(`${at}: "${s.text}" does not fit in ${s.id} (${Math.round(s.w)} x ${Math.round(s.h)}): ${s.w < 34 ? 'no text fits in a box this narrow. Show fewer boxes (lower what the control allows), put them on several rows (D.grid), or leave the text of narrow boxes empty' : 'use a bigger box or fewer words'}`, `fit ${kind(s.id)}`);
          if (sub?.over) bad(`${at}: the sub text "${s.sub}" is too long for ${s.id} (${Math.round(s.w)} wide)`, `sub ${kind(s.id)}`);
        }
        if (s.k === 'box' && !s.over || s.k === 'plot' || s.k === 'bar') boxes.push(s);
      }
      // a region holds a thing or leaves it alone
      for (const a of items.values()) if (a.k === 'area') for (const s of boxes) {
        const dx = Math.abs(a.x - s.x), dy = Math.abs(a.y - s.y), apart = dx > (a.w + s.w) / 2 - 4 || dy > (a.h + s.h) / 2 - 4, within = dx <= (a.w - s.w) / 2 + 4 && dy <= (a.h - s.h) / 2 + 4;
        if (!apart && !within) bad(`${at}: the edge of the area ${a.id} cuts through ${s.id}: place the area (x, y = its centre) so that it holds it completely or stays clear of it`, `area ${kind(a.id)} ${kind(s.id)}`);
      }
      // arrows go round what they have nothing to do with
      for (const q of items.values()) if (q.k === 'link') {
        const s = inWay(q, items); // the kit already tried every bend
        if (s) bad(`${at}: the arrow ${q.id} runs through ${s.id} and no bend gets round it: move one of the boxes`, `cross ${kind(q.id)} ${kind(s.id)}`);
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2), h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
        if (w > 3 && h > 3 && w * h > 0.08 * Math.min(a.w * a.h, b.w * b.h)) bad(`${at}: ${a.id} and ${b.id} are drawn on top of each other`, `over ${a.id.replace(/\d+/g, '#')} ${b.id.replace(/\d+/g, '#')}`);
      }
    }

    const first = run(base, 'the starting settings', true);
    if (!first) return '';
    if (first.frames.length < 8) bad(`only ${first.frames.length} frames: show the process step by step, one change at a time (8 to 40 frames)`);
    if (!first.frames.some((f) => f?.say)) bad('no frame has a "say" line: tell in a few words what happens in each frame');
    stages.forEach((s, i) => { if (!first.frames.some((f) => f?.stage === i)) bad(`stage ${i} ("${s.name}") never happens with the starting settings`); });
    const ids = new Map();
    for (const f of first.frames) if (f) for (const [id, s] of board.frame(def, f, base).items) ids.set(id, s);
    stages.forEach((s) => (s.focus || []).forEach((id) => { if (![...ids.values()].some((x) => belongs(x, id))) warn.push(`stage "${s.name}": focus "${id}" is never drawn, the page ignores it`); }));
    if (!same(first.print, run(base, 'the starting settings', true)?.print)) bad('two runs with the same settings differ: do not use Math.random() or the clock, write the numbers down or use a seeded generator');

    // every control on its own, then the presets
    for (const c of controls) {
      let moves = false;
      for (const v of values(c, 7)) { const r = run({ ...base, [c.key]: v }, `${c.key} = ${v}`, false); if (r && r.print !== run(base, 'the starting settings', false)?.print) moves = true; }
      if (!moves) bad(`the control "${c.label}" changes nothing the user can see`);
    }
    for (const p of def.presets || []) run({ ...base, ...p.set }, `the preset ${p.name}`, true);

    const tell = (c, name) => {
      const fr = simulate(def, c);
      return `${name} ${JSON.stringify(c)}\n` + fr.slice(0, 60).map((f, i) => `${i + 1}. [${stages[f.stage]?.name}] ${f.say ?? ''} | ${(def.readouts || []).map((r) => { const v = r.value(f, c, fr); return `${r.label}: ${v !== null && typeof v === 'object' ? v.text : v}`; }).join(', ')}`).join('\n');
    };
    if (!problems.length) {
      const last = Object.fromEntries(controls.map((c) => [c.key, values(c, 2).at(-1)]));
      story = [tell(base, 'Starting settings'), tell(last, 'Every control at its last value'), ...(def.presets || []).slice(0, 2).map((p) => tell({ ...base, ...p.set }, `Preset ${p.name}`))].join('\n\n').slice(0, 24000);
    }

    // challenges: not solved at the start, and possible to solve
    const combos = [];
    (function walk(i, c) { if (combos.length >= 4000) return; if (i === controls.length) { combos.push(c); return; } for (const v of values(controls[i], controls.length > 3 ? 5 : controls.length > 2 ? 11 : 41)) walk(i + 1, { ...c, [controls[i].key]: v }); })(0, {});
    const open = [], solved = [], early = [];
    tasks.forEach((t, i) => {
      if (!t.ask || typeof t.check !== 'function') { bad(`task ${i} needs ask and check(c, frames)`); return; }
      try { (t.check({ ...base }, first.frames) ? early : open).push(t); } catch (e) { bad(`task "${t.ask}": check fails: ${e.message}`); }
    });
    // the page leaves those out, so one real challenge is enough
    early.forEach((t) => { const m = `task "${t.ask}" is already solved with the starting settings: give a control another starting value, or ask for a result the start does not have`; if (open.length) warn.push(m); else bad(m); });
    const until = Date.now() + 6000;
    let tried = 0;
    // first a spread of settings, then every single one: an exact answer (7% and 11 years) falls between the spread
    const every = controls.map((c) => values(c, Infinity)), total = every.reduce((n, v) => n * v.length, 1);
    const all = function* () {
      yield* combos;
      if (total <= combos.length) return;
      let hop = Math.max(1, Math.floor(total * 0.618)); while (gcd(hop, total) > 1) hop++;   // jumps about, so running out of time still means a fair search
      for (let n = 0, k = 0; n < total; n++, k = (k + hop) % total) { let q = k; yield Object.fromEntries(controls.map((c, i) => { const v = every[i][q % every[i].length]; q = Math.floor(q / every[i].length); return [c.key, v]; })); }
    };
    let finished = true;
    for (const c of all()) {
      if (!open.length || Date.now() > until) { finished = !open.length; break; }
      tried++;
      let fr; try { fr = simulate(def, c); } catch (e) { bad(`simulate() fails with ${JSON.stringify(c)}: ${e.message}`, `sim ${e.message}`); continue; }
      for (let i = open.length - 1; i >= 0; i--) { try { if (open[i].check({ ...c }, fr)) { solved.push([open[i], c]); open.splice(i, 1); } } catch (e) { bad(`task "${open[i].ask}": check fails with ${JSON.stringify(c)}: ${e.message}`, `task ${open[i].ask}`); open.splice(i, 1); } }
    }
    open.forEach((t) => (finished ? bad(`task "${t.ask}" cannot be solved with any setting of the controls (${tried} tried)`) : warn.push(`task "${t.ask}": no solution found in ${tried} settings`)));
    // the reviewer also sees every task solved, next to what the user is told then
    if (!problems.length) story += solved.map(([t, c]) => `\n\n${tell(c, `Task "${t.ask}", solved with`)}\nThe user is then told: "${t.why ?? ''}"`).join('').slice(0, 16000);
    if (!tasks.length) warn.push('no tasks: give the user one or two things to try');
    if (!(def.simplified || []).length) warn.push('no "simplified" list: say what the diagram leaves out');
    return `${first.frames.length} frames, ${ids.size} shapes, ${stages.length} stages, ${controls.length} controls, ${tasks.length} tasks`;
  }
}
