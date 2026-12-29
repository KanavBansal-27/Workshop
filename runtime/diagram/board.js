// The drawing kit for diagrams (`D` in diagram.js) and the geometry behind it. No DOM: check.mjs runs it in Node too.
// A frame is drawn from scratch into a list of shapes keyed by id. The page glides every shape from where it was in the
// frame before to where it is now, so an id that lives on in the next frame moves, and a new one fades in.

export const TONES = ['plain', 'blue', 'amber', 'red', 'green', 'purple', 'grey'];
const SHAPES = ['box', 'pill', 'circle', 'db', 'diamond'];
const STATES = ['', 'on', 'off'];
const CHAR = 0.55;                      // average width of a letter, in font sizes

/** Breaks text into lines that fit w x h, with the biggest font size from max down to min. `over` = it does not fit. */
export function fitText(text, w, h, max = 17, min = 12) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  let lines = [];
  for (let size = max; size >= min; size--) {
    const room = Math.max(1, Math.floor(w / (size * CHAR)));
    lines = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last != null && last.length + 1 + word.length <= room) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
    }
    if (lines.every((l) => l.length <= room) && lines.length * size * 1.18 <= h) return { lines, size, over: false };
  }
  return { lines, size: min, over: words.length > 0 };
}

export function makeBoard() {
  let items = new Map(), problems = [], places = new Map(); // places: 'list.2' -> the id that item gave itself
  const place = (at, id) => { if (id == null) return at; places.set(at, String(id)); return id; };
  const bad = (m) => { if (problems.length < 40) problems.push(m); };
  const num = (id, o, k, d) => {
    const v = o[k] ?? d;
    if (typeof v !== 'number' || !Number.isFinite(v)) { bad(`${id}: ${k} must be a number (got ${v})`); return d ?? 0; }
    return v;
  };
  const pick = (id, what, v, list, d) => { if (v == null || v === false) return d; if (!list.includes(v)) { bad(`${id}: unknown ${what} "${v}" (use ${list.filter(Boolean).join(', ')})`); return d; } return v; };
  const put = (id, s) => {
    id = String(id);
    if (items.has(id)) bad(`the id "${id}" is drawn twice in one frame`);
    items.set(id, { ...s, id });
    return id;
  };
  const look = (id, o) => ({ tone: pick(id, 'tone', o.tone, TONES, 'plain'), state: pick(id, 'state', o.state, STATES, ''), info: o.info ? String(o.info) : '', name: o.name ? String(o.name) : '' });
  const str = (v) => (v == null ? '' : String(v));
  const asItem = (it) => (it !== null && typeof it === 'object' ? it : { text: it });

  const D = {
    box(id, o = {}) {
      const shape = pick(id, 'shape', o.shape, SHAPES, 'box');
      const w = num(id, o, 'w', shape === 'circle' ? 64 : 130), h = num(id, o, 'h', shape === 'circle' ? w : 58);
      return put(id, { k: 'box', x: num(id, o, 'x'), y: num(id, o, 'y'), w, h, shape, text: str(o.text), sub: str(o.sub), over: !!o.over, ...look(id, o) });
    },
    area(id, o = {}) {
      return put(id, { k: 'area', x: num(id, o, 'x'), y: num(id, o, 'y'), w: num(id, o, 'w', 200), h: num(id, o, 'h', 120), text: str(o.text), ...look(id, o) });
    },
    text(id, o = {}) {
      return put(id, { k: 'text', x: num(id, o, 'x'), y: num(id, o, 'y'), size: num(id, o, 'size', 16), align: pick(id, 'align', o.align, ['start', 'middle', 'end'], 'middle'), text: str(o.text), ...look(id, o) });
    },
    /** Cells side by side. An item with its own id keeps its identity when it changes place. */
    row(id, o = {}) {
      const x = num(id, o, 'x'), y = num(id, o, 'y'), w = num(id, o, 'w', 64), h = num(id, o, 'h', 56), gap = num(id, o, 'gap', 8);
      const list = Array.isArray(o.items) ? o.items : (bad(`${id}: items must be an array`), []);
      const down = o.dir === 'y', at = (i) => (down ? [x, y + i * (h + gap)] : [x + i * (w + gap), y]);
      for (let i = 0; i < (o.slots ?? 0); i++) { const [sx, sy] = at(i); put(`${id}.slot${i}`, { k: 'slot', x: sx, y: sy, w, h, tone: 'plain', state: '' }); }
      list.forEach((raw, i) => {
        if (raw == null) return;                       // an empty place
        const it = asItem(raw), [ix, iy] = at(i), key = place(`${id}.${i}`, it.id);
        put(key, { k: 'box', in: id, x: ix, y: iy, w, h, shape: 'box', text: str(it.text), sub: str(it.sub), ...look(key, it) });
      });
      if (o.label) put(`${id}.label`, { k: 'text', x: x - w / 2, y: y - h / 2 - 16, size: 14, align: 'start', text: str(o.label), tone: 'grey', state: '' });
      return id;
    },
    /** A table or matrix. Cells: a value, or { text, tone, state, heat 0..1 }. */
    grid(id, o = {}) {
      const x = num(id, o, 'x'), y = num(id, o, 'y'), w = num(id, o, 'w', 56), h = num(id, o, 'h', 44);
      (Array.isArray(o.cells) ? o.cells : (bad(`${id}: cells must be an array of rows`), [])).forEach((r, i) => (Array.isArray(r) ? r : []).forEach((raw, j) => {
        if (raw == null) return;
        const c = asItem(raw), key = place(`${id}.${i}.${j}`, c.id);
        put(key, { k: 'box', cell: true, in: id, x: x + j * w, y: y + i * h, w: w - 3, h: h - 3, shape: 'box', text: str(c.text), sub: '', heat: c.heat == null ? 0 : Math.min(1, Math.max(0, num(key, c, 'heat', 0))), ...look(key, c) });
      }));
      (o.cols || []).forEach((t, j) => put(`${id}.col${j}`, { k: 'text', x: x + j * w, y: y - h / 2 - 12, size: 13, align: 'middle', text: str(t), tone: 'grey', state: '' }));
      (o.rows || []).forEach((t, i) => put(`${id}.row${i}`, { k: 'text', x: x - w / 2 - 10, y: y + i * h, size: 13, align: 'end', text: str(t), tone: 'grey', state: '' }));
      return id;
    },
    /** Bars standing on one line. x, y = centre of the whole chart. */
    bars(id, o = {}) {
      const x = num(id, o, 'x'), y = num(id, o, 'y'), w = num(id, o, 'w', 420), h = num(id, o, 'h', 200);
      const vals = (o.values || []).map((v) => (v !== null && typeof v === 'object' ? v : { v }));
      const max = o.max ?? Math.max(1e-9, ...vals.map((v) => Math.abs(+v.v) || 0)), step = w / Math.max(1, vals.length);
      put(`${id}.base`, { k: 'line', x, y: y + h / 2, w, h: 0, tone: 'grey', state: '' });
      vals.forEach((v, i) => {
        const key = place(`${id}.${i}`, v.id), val = num(key, v, 'v', 0), bh = Math.max(2, Math.min(1, Math.abs(val) / max) * (h - 22));
        put(key, { k: 'bar', in: id, x: x - w / 2 + (i + 0.5) * step, y: y + h / 2 - bh / 2, w: Math.min(90, step * 0.78), h: bh, text: str(v.text ?? val), label: str(v.label), ...look(key, v) });
      });
      return id;
    },
    /** A graph. x, y = centre. mark = [x, y] puts a dot at a point (the present state). */
    plot(id, o = {}) {
      const s = (o.series || []).map((q, i) => ({ name: str(q.name), tone: pick(id, 'tone', q.tone, TONES, ['blue', 'amber', 'green', 'red', 'purple'][i % 5]), dashed: !!q.dashed, points: (q.points || []).filter((p) => Array.isArray(p)) }));
      const pts = s.flatMap((q) => q.points);
      if (pts.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) bad(`${id}: every point must be [number, number]`);
      const span = (k, given) => {
        if (Array.isArray(given) && Number.isFinite(given[0]) && Number.isFinite(given[1]) && given[1] > given[0]) return given.slice(0, 2);
        const v = pts.map((p) => p[k]).filter(Number.isFinite), a = Math.min(...v, k ? 0 : Infinity), b = Math.max(...v);
        return v.length && b > a ? [a, b] : [Number.isFinite(a) ? a : 0, (Number.isFinite(a) ? a : 0) + 1];
      };
      const mark = Array.isArray(o.mark) ? o.mark.slice(0, 2) : null;
      if (mark && !mark.every(Number.isFinite)) bad(`${id}: mark must be [number, number]`);
      return put(id, { k: 'plot', x: num(id, o, 'x'), y: num(id, o, 'y'), w: num(id, o, 'w', 420), h: num(id, o, 'h', 220), series: s, xs: span(0, o.xRange), ys: span(1, o.yRange), xLabel: str(o.xLabel), yLabel: str(o.yLabel), mark, ...look(id, o) });
    },
    link(id, o = {}) {
      return put(id, { k: 'link', from: o.from, to: o.to, text: str(o.text), bend: num(id, o, 'bend', 0), dashed: !!o.dashed, arrow: o.arrow === false ? '' : o.arrow === 'both' ? 'both' : 'end', ...look(id, o) });
    },
    /** Something that travels from one place to another during this frame. */
    send(id, o = {}) {
      return put(id, { k: 'send', from: o.from, to: o.to, text: str(o.text), bend: num(id, o, 'bend', 0), ...look(id, { tone: 'blue', ...o }) });
    },
  };

  return {
    D,
    /** Draws one frame: { items: Map(id -> shape), problems }. */
    frame(def, f, c) {
      items = new Map(); problems = []; places = new Map();
      def.draw(D, f, c);
      for (const s of items.values()) {
        if (s.k !== 'link' && s.k !== 'send') continue;
        for (const end of ['from', 'to']) {
          if (!Array.isArray(s[end]) && !items.has(String(s[end])) && places.has(String(s[end]))) s[end] = places.get(String(s[end]));
          const e = s[end];
          if (Array.isArray(e) ? !(Number.isFinite(e[0]) && Number.isFinite(e[1])) : !solid(items.get(String(e)))) bad(`${s.id}: ${end} is "${e}", but no box with that id is drawn in this frame. Drawn are: ${[...items.values()].filter(solid).map((q) => q.id).slice(0, 14).join(', ')}`);
        }
      }
      for (const s of [...items.values()]) if (s.k === 'link') goRound(s, items);
      return { items, problems };
    },
  };
}

/** Is this shape the part `id`, or one of its pieces (a cell of a row, a bar of a chart)? */
export const belongs = (s, id) => s.id === id || s.in === id || s.id.startsWith(`${id}.`);

/** Is s lit when `id` is in focus? An area lights everything that lies inside it. */
export const litBy = (s, id, items) => {
  if (belongs(s, id)) return true;
  const a = items.get(id);
  return a?.k === 'area' && s.x != null && Math.abs(s.x - a.x) < a.w / 2 && Math.abs(s.y - a.y) < a.h / 2;
};

/** Shapes a link can end on. */
export const solid = (s) => !!s && ['box', 'bar', 'area', 'slot', 'plot'].includes(s.k);

export function shapePath(shape, w, h) {
  const a = w / 2, b = h / 2;
  if (shape === 'circle') return `M${-a} 0A${a} ${b} 0 1 1 ${a} 0A${a} ${b} 0 1 1 ${-a} 0Z`;
  if (shape === 'diamond') return `M0 ${-b}L${a} 0L0 ${b}L${-a} 0Z`;
  if (shape === 'db') { const e = Math.min(9, b / 3); return `M${-a} ${-b + e}A${a} ${e} 0 0 1 ${a} ${-b + e}V${b - e}A${a} ${e} 0 0 1 ${-a} ${b - e}ZM${-a} ${-b + e}A${a} ${e} 0 0 0 ${a} ${-b + e}`; }
  const r = Math.min(shape === 'pill' ? b : 9, a, b);
  return `M${-a + r} ${-b}H${a - r}Q${a} ${-b} ${a} ${-b + r}V${b - r}Q${a} ${b} ${a - r} ${b}H${-a + r}Q${-a} ${b} ${-a} ${b - r}V${-b + r}Q${-a} ${-b} ${-a + r} ${-b}Z`;
}

const inside = (s, x, y, m) => {
  if (!s || s.w == null) return false;
  const a = s.w / 2 + m, b = s.h / 2 + m, dx = Math.abs(x - s.x), dy = Math.abs(y - s.y);
  return s.shape === 'circle' ? (dx / a) ** 2 + (dy / b) ** 2 < 1 : s.shape === 'diamond' ? dx / a + dy / b < 1 : dx < a && dy < b;
};

/** The curve between two shapes, cut off at their edges: { d, at(k), a, b, angle at the end and start }. */
export function route(link, find) {
  const end = (e) => (Array.isArray(e) ? { x: e[0], y: e[1] } : find(String(e)));
  const A = end(link.from), B = end(link.to);
  if (!A || !B) return null;
  let p;                                              // cubic control points
  if (A === B || link.from === link.to) {             // a loop over the top of its own box
    const w = Math.min(34, (A.w || 40) / 3), top = A.y - (A.h || 40) / 2 - 3;
    p = [[A.x - w, top], [A.x - w * 1.5, top - 48], [A.x + w * 1.5, top - 48], [A.x + w, top]];
  } else {
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1;
    const q = [(A.x + B.x) / 2 + (dy / L) * link.bend * 2, (A.y + B.y) / 2 - (dx / L) * link.bend * 2];
    const Q = (t) => [(1 - t) ** 2 * A.x + 2 * t * (1 - t) * q[0] + t * t * B.x, (1 - t) ** 2 * A.y + 2 * t * (1 - t) * q[1] + t * t * B.y];
    let t0 = 0, t1 = 1;
    for (let i = 0; i <= 100; i++) { const [x, y] = Q(i / 100); if (!inside(A, x, y, 3)) { t0 = i / 100; break; } }
    for (let i = 100; i >= 0; i--) { const [x, y] = Q(i / 100); if (!inside(B, x, y, 6)) { t1 = i / 100; break; } }
    if (t1 <= t0) { t0 = 0; t1 = 1; }
    const mid = (k) => (1 - t0) * (1 - t1) * [A.x, A.y][k] + (t0 * (1 - t1) + t1 * (1 - t0)) * q[k] + t0 * t1 * [B.x, B.y][k];
    const s = Q(t0), e = Q(t1), m = [mid(0), mid(1)];
    p = [s, [s[0] + (2 / 3) * (m[0] - s[0]), s[1] + (2 / 3) * (m[1] - s[1])], [e[0] + (2 / 3) * (m[0] - e[0]), e[1] + (2 / 3) * (m[1] - e[1])], e];
  }
  const n = (v) => v.toFixed(1);
  return {
    d: `M${n(p[0][0])} ${n(p[0][1])}C${p.slice(1).map((v) => `${n(v[0])} ${n(v[1])}`).join(' ')}`,
    at(t) { const u = 1 - t; return [0, 1].map((k) => u ** 3 * p[0][k] + 3 * u * u * t * p[1][k] + 3 * u * t * t * p[2][k] + t ** 3 * p[3][k]); },
  };
}

/** The first box that a link runs through although it has nothing to do with it, or null. */
export function inWay(link, items) {
  const ends = [link.from, link.to].map((e) => (Array.isArray(e) ? null : items.get(String(e))));
  const way = route(link, (id) => { const s = items.get(id); return solid(s) ? s : null; });
  if (!way) return null;
  for (const s of items.values()) {
    if (s.k !== 'box' || s.over || ends.includes(s)) continue;
    if (ends.some((a) => a?.k === 'area' && Math.abs(a.x - s.x) < a.w / 2 && Math.abs(a.y - s.y) < a.h / 2)) continue; // it lies inside the end
    let hits = 0;
    for (let i = 1; i < 40; i++) { const [x, y] = way.at(i / 40); if (Math.abs(x - s.x) < s.w / 2 - 5 && Math.abs(y - s.y) < s.h / 2 - 5) hits++; }
    if (hits > 2) return s;
  }
  return null;
}

/** Bends a link that would run through a box, by as little as it takes, and what is sent along it too. */
function goRound(link, items) {
  if (!inWay(link, items)) return;
  const bend = [0, 25, -25, 50, -50, 80, -80, 120, -120].find((b) => !inWay({ ...link, bend: b }, items));
  if (bend == null) return;                           // the checker reports it
  for (const s of items.values()) if (s.k === 'send' && s.bend === link.bend) {
    if (String(s.from) === String(link.from) && String(s.to) === String(link.to)) s.bend = bend;
    else if (s.bend === 0 && String(s.from) === String(link.to) && String(s.to) === String(link.from)) s.bend = -bend;
  }
  link.bend = bend;
}

/** Outer edges of a drawn frame: [left, top, right, bottom]. */
export function bounds(items, box = [Infinity, Infinity, -Infinity, -Infinity]) {
  const add = (x, y, a, b) => { box[0] = Math.min(box[0], x - a); box[1] = Math.min(box[1], y - b); box[2] = Math.max(box[2], x + a); box[3] = Math.max(box[3], y + b); };
  for (const s of items.values()) {
    if (s.k === 'text') { const w = s.text.length * s.size * CHAR, a = s.align === 'start' ? w / 2 : s.align === 'end' ? -w / 2 : 0; add(s.x + a, s.y, w / 2, s.size * 0.7); }
    else if (s.k === 'link') { const r = route(s, (id) => items.get(id)); if (r) for (const t of [0.25, 0.5, 0.75]) { const [x, y] = r.at(t); add(x, y, t === 0.5 ? s.text.length * 4 : 4, s.text ? 14 : 4); } }
    else if (s.k === 'bar') add(s.x, s.y + 4, s.w / 2, s.h / 2 + 22);
    else if (s.k !== 'send') add(s.x, s.y, s.w / 2, s.h / 2);
  }
  return box;
}

/** The value every control starts with. */
export const defaults = (def) => Object.fromEntries((def.controls || []).map((c) => [c.key, c.value ?? (c.options ? optionValue(c.options[0]) : c.min ?? 0)]));
export const optionValue = (o) => (o !== null && typeof o === 'object' ? o.value : o);
export const optionLabel = (o) => (o !== null && typeof o === 'object' ? String(o.label ?? o.value) : String(o));

/** Runs the simulation and gives every frame a valid stage. */
export function simulate(def, c) {
  const frames = def.simulate({ ...c });
  if (!Array.isArray(frames) || !frames.length) throw new Error('simulate(c) must return an array with at least one frame');
  return frames;
}
