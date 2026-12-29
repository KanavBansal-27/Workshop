// The same circuit, built for real: lays the parts of circuit.json out on a solderless breadboard and works out the
// jumper wires, so someone could copy it with their hands. `planBoard` is plain logic (it also runs in Node, where
// check.mjs proves that the finished board connects exactly the nets of the schematic). `drawBoard` draws it in SVG.
//
// Board coordinates are in hole pitches (0.1 inch). Columns 1..N run left to right. Rows from the top:
//   0 + rail, 1 - rail | 3..7 = j i h g f | gap | 10..14 = e d c b a | 16 + rail, 17 - rail
// The five holes of one column on one side of the gap are joined inside the board; that is a "strip".

import { parseValue, isGround, normType } from './sim.js';

const ROWS = { 3: 'j', 4: 'i', 5: 'h', 6: 'g', 7: 'f', 10: 'e', 11: 'd', 12: 'c', 13: 'b', 14: 'a' };
const TOP = [3, 4, 5, 6, 7], BOT = [10, 11, 12, 13, 14];
const RAILS = { top: { '+': 0, '-': 1 }, bot: { '+': 16, '-': 17 } };
export const GND = 'gnd';

// logic chips you can really buy; units = the pins of each gate inside, in the order the circuit lists them
const Q4 = [[1, 2, 3], [4, 5, 6], [9, 10, 8], [12, 13, 11]];
const CHIPS = {
  timer555: { name: 'NE555', n: 8, units: [[1, 2, 3, 4, 5, 6, 7, 8]] },
  and: { name: '74HC08', n: 14, units: Q4, vcc: 14, gnd: 7 }, or: { name: '74HC32', n: 14, units: Q4, vcc: 14, gnd: 7 },
  nand: { name: '74HC00', n: 14, units: Q4, vcc: 14, gnd: 7 }, xor: { name: '74HC86', n: 14, units: Q4, vcc: 14, gnd: 7 },
  nor: { name: '74HC02', n: 14, units: [[2, 3, 1], [5, 6, 4], [8, 9, 10], [11, 12, 13]], vcc: 14, gnd: 7 },
  xnor: { name: '74HC7266', n: 14, units: [[1, 2, 3], [5, 6, 4], [8, 9, 10], [12, 13, 11]], vcc: 14, gnd: 7 },
  not: { name: '74HC04', n: 14, units: [[1, 2], [3, 4], [5, 6], [9, 8], [11, 10], [13, 12]], vcc: 14, gnd: 7 },
  dff: { name: '74HC74', n: 14, units: [[2, 3, 5, 6], [12, 11, 9, 8]], vcc: 14, gnd: 7, high: [[1, 4], [13, 10]] },
  counter: { name: '74HC163', n: 16, units: [[2, 14, 13, 12, 11]], vcc: 16, gnd: 8, high: [[1, 7, 9, 10]] },
  opamp: { name: 'TL071', n: 8, units: [[3, 2, 6]], amp: true },
};
const SEG = { a: 7, b: 6, c: 4, d: 2, e: 1, f: 9, g: 10, com: 3 };   // the usual 10-pin common cathode display

// parts that push into the board: where the legs go and which holes the body covers, relative to the first leg.
// `mir` parts can also be turned round, so their body sits on the other side of the legs.
const span = (list, tall = 0) => list.map((s) => ({ legs: [[0, 0], [s, 0]], box: [0, -tall, s, 0] }));
const SHAPES = {
  resistor: span([4, 5, 3, 6]), diode: span([4, 3, 5]), zener: span([4, 3, 5]), inductor: span([4, 5]),
  led: span([1, 2], 1), switch: [{ legs: [[0, 0], [2, 0]], box: [0, -1, 2, 0] }],
  buzzer: [{ legs: [[0, 0], [2, 0]], box: [0, -1, 2, 1] }],
  pot: [{ legs: [[0, 0], [1, 0], [2, 0]], box: [0, -2, 2, 0] }],
  npn: [{ legs: [[2, 0], [1, 0], [0, 0]], box: [0, -1, 2, 0] }],   // 2N3904, flat side towards you: E B C
  pnp: [{ legs: [[2, 0], [1, 0], [0, 0]], box: [0, -1, 2, 0] }],
  nmos: [{ legs: [[2, 0], [1, 0], [0, 0]], box: [0, -1, 2, 0] }],  // 2N7000: S G D
};
const CAP_BIG = span([1, 2], 1), CAP_SMALL = span([2, 3]);
const SOURCES = ['battery', 'dc', 'ac', 'clock'];
const OFF = new Set([...SOURCES, 'motor', 'lamp', 'relay']);

export function planBoard(comps, logicV = 5) {
  const parts = comps.filter((c) => normType(c.type) !== 'ground' && c.pins);
  const netOf = (name) => (isGround(name) ? GND : String(name));
  const count = new Map();
  parts.forEach((c) => c.pins.forEach((p) => count.set(netOf(p), (count.get(netOf(p)) || 0) + 1)));

  // ---- the + rail: the supply net, or what is behind the power switch if more parts hang on that ----
  let plus = null, plusV = 0;
  const main = parts.find((c) => (c.type === 'battery' || c.type === 'dc') && netOf(c.pins[1]) === GND);
  if (main) {
    plus = netOf(main.pins[0]); plusV = parseValue(main.value, 9);
    for (const s of parts) if (s.type === 'switch') {
      const [a, b] = s.pins.map(netOf), other = a === plus ? b : b === plus ? a : null;
      if (other && other !== GND && count.get(other) > count.get(plus)) { plus = other; break; }
    }
  }
  const railOf = (net) => (net === GND ? '-' : net === plus ? '+' : null);

  // ---- chips: gates of one kind share a package, like on a real bench ----
  const chips = [], notes = [], extra = new Map();   // extra: supplies the schematic leaves out (chip power)
  const power = (v) => {
    if (Math.abs(v) < 0.3) return GND;
    if (plus && Math.abs(plusV - v) < 0.6) return plus;
    const net = `${v > 0 ? '+' : '−'}${Math.abs(v)} V supply`;
    extra.set(net, v); return net;
  };
  for (const c of parts) {
    const d = CHIPS[c.type];
    if (!d) continue;
    let chip = d.units.length > 1 && chips.find((k) => k.def === d && k.units.length < d.units.length);
    if (!chip) { chip = { def: d, name: d.name, n: d.n, units: [], nets: new Map(), owner: new Map() }; chips.push(chip); }
    const u = chip.units.length; chip.units.push(c);
    d.units[u].forEach((pin, k) => { chip.nets.set(pin, netOf(c.pins[k])); chip.owner.set(pin, [c, k]); });
    (d.high?.[u] || []).forEach((pin) => chip.nets.set(pin, power(logicV)));
    if (d.vcc) { chip.nets.set(d.vcc, power(logicV)); chip.nets.set(d.gnd, GND); }
    if (d.amp) { const r = Array.isArray(c.rails) ? c.rails.map((x) => parseValue(x, 0)) : [-12, 12]; chip.nets.set(4, power(r[0])); chip.nets.set(7, power(r[1])); }
  }
  for (const c of parts) if (c.type === 'sevenseg') {
    const chip = { def: null, seven: true, name: '7-segment display', n: 10, units: [c], nets: new Map(), owner: new Map() };
    'abcdefg'.split('').concat('com').forEach((s, k) => { chip.nets.set(SEG[s], netOf(c.pins[k])); chip.owner.set(SEG[s], [c, k]); });
    chips.push(chip);
  }
  for (const c of parts) if (c.type === 'pushbutton') {
    const chip = { button: true, name: 'push button', n: 4, units: [c], nets: new Map([[1, netOf(c.pins[0])], [2, netOf(c.pins[1])], [3, netOf(c.pins[1])], [4, netOf(c.pins[0])]]), owner: new Map([[1, [c, 0]], [2, [c, 1]]]) };
    chips.push(chip);
  }
  if (chips.some((k) => k.def?.high || (k.def && k.def.vcc))) notes.push('Tie the unused inputs of a logic chip to the − rail so they do not float.');

  const small = parts.filter((c) => !CHIPS[c.type] && !OFF.has(c.type) && c.type !== 'sevenseg' && c.type !== 'pushbutton');
  const off = parts.filter((c) => OFF.has(c.type));
  for (const cols of [30, 63, 126, 252]) { const r = layout(cols); if (r) return r; }
  return null;

  function layout(cols) {
    const holes = new Map();   // "col,row" -> part / wire that uses or covers it
    const strips = new Map();  // "col,side" -> { col, side, net, pins }
    const key = (c, r) => `${c},${r}`, sideOf = (r) => (r < 9 ? 'top' : 'bot'), rowsOf = (s) => (s === 'top' ? TOP : BOT);
    const stripAt = (c, side) => strips.get(`${c},${side}`);
    const free = (c, side) => rowsOf(side).filter((r) => !holes.has(key(c, r)));
    const claim = (c, r, net, pin, who) => {
      const side = sideOf(r); let s = stripAt(c, side);
      if (!s) strips.set(`${c},${side}`, (s = { col: c, side, net, pins: [], links: 0 }));
      if (s.net !== net) throw new Error('strip clash');
      holes.set(key(c, r), who); if (pin) s.pins.push(pin);
      return s;
    };
    const placed = [];

    // chips over the gap, pin 1 bottom left
    let x = chips.length ? 4 : 1;
    for (const k of chips) {
      const half = k.n / 2, wide = k.button ? 3 : half;
      if (x + wide > cols) return null;
      const lo = k.seven ? 12 : 10, hi = k.seven ? 6 : 7;
      const spot = (pin) => (k.button ? [x + (pin === 1 || pin === 4 ? 0 : 2), pin <= 2 ? 10 : 7] : pin <= half ? [x + pin - 1, lo] : [x + k.n - pin, hi]);
      for (let c = x; c < x + wide; c++) for (let r = hi; r <= lo; r++) holes.set(key(c, r), k);
      const legs = [];
      for (let pin = 1; pin <= k.n; pin++) {
        const [c, r] = spot(pin), net = k.nets.get(pin);
        legs.push({ pin, col: c, row: r, net });
        if (net == null) strips.set(`${c},${sideOf(r)}`, { col: c, side: sideOf(r), net: `(unused ${k.name} pin ${pin})`, dead: true, pins: [], links: 0 });
        else { const s = claim(c, r, net, k.owner.get(pin), k); if (k.button && pin > 2) s.twin = true; }   // joined to its partner inside the button
      }
      placed.push({ kind: k.button ? 'button' : k.seven ? 'seven' : 'chip', chip: k, comps: k.units, x, wide, lo, hi, legs });
      x += wide + (k.button ? 2 : 4);
    }

    // everything else: try every position, keep the one that needs the fewest and shortest wires
    const reserve = (net) => (railOf(net) ? 1 : 2);
    const nearest = (net, c, side) => { let d = Infinity; for (const s of strips.values()) if (s.net === net) d = Math.min(d, Math.abs(s.col - c) + (s.side === side ? 0 : 5)); return d; };
    const todo = small.slice();
    let edge = placed.length ? x : 6;
    while (todo.length) {
      const known = (c) => c.pins.filter((p) => !railOf(netOf(p)) && [...strips.values()].some((s) => s.net === netOf(p))).length;
      todo.sort((a, b) => known(b) - known(a));
      const c = todo.shift(), nets = c.pins.map(netOf);
      const big = c.type === 'capacitor' && parseValue(c.value, 1e-6) >= 0.9e-6;
      let best = null;
      for (const sh of c.type === 'capacitor' ? (big ? CAP_BIG : CAP_SMALL) : SHAPES[c.type] || SHAPES.resistor) for (const turn of [0, 1]) {
        const legs = sh.legs.map(([a, b]) => [turn ? sh.box[2] - a : a, turn ? -b : b]);
        const box = turn ? [0, -sh.box[3], sh.box[2], -sh.box[1]] : sh.box;
        for (const R of [TOP, BOT]) for (const r of R) {
          if (r + box[1] < R[0] || r + box[3] > R[4]) continue;
          for (let c0 = 1; c0 + sh.box[2] <= cols; c0++) {
            let cost = Math.max(0, c0 + sh.box[2] - edge) * 0.12 + (R === TOP ? 0 : 0.2) + sh.box[2] * 0.1, ok = true;
            for (let a = c0 + box[0]; ok && a <= c0 + box[2]; a++) for (let b = r + box[1]; b <= r + box[3]; b++) if (holes.has(key(a, b))) { ok = false; break; }
            if (!ok) continue;
            const mine = new Map();
            for (let k = 0; ok && k < legs.length; k++) {
              const col = c0 + legs[k][0], side = sideOf(r), s = stripAt(col, side), net = nets[k];
              if ((s && s.net !== net) || (mine.has(col) && mine.get(col) !== net)) { ok = false; break; }
              mine.set(col, net);
              // the body must leave room for the wires this strip still needs
              let left = 0; for (const q of R) if (!holes.has(key(col, q)) && !(col >= c0 + box[0] && col <= c0 + box[2] && q >= r + box[1] && q <= r + box[3])) left++;
              if (left < reserve(net)) { ok = false; break; }
              // a wire must not have to cross this body to reach its rail or the next strip
              const away = [...Array(5).keys()].map((q) => R[q]).filter((q) => !holes.has(key(col, q)) && (R === TOP ? q < r + box[1] : q > r + box[3])).length;
              if (!away) cost += railOf(net) ? 4 : 1.5;
              if (s) cost += 0;
              else if (railOf(net)) cost += 2.2;
              else { const d = nearest(net, col, side); cost += d < Infinity ? 4 + d * 0.35 : 0.8; }
            }
            // do not bury the wire holes of strips that merely lie under the body
            for (let a = c0 + box[0]; ok && a <= c0 + box[2]; a++) {
              const s = stripAt(a, sideOf(r));
              if (s && !s.dead && !mine.has(a)) { let left = 0; for (const q of R) if (!holes.has(key(a, q)) && !(q >= r + box[1] && q <= r + box[3])) left++; if (left < reserve(s.net)) ok = false; else cost += 2; }
            }
            // parts stacked in the same columns are hard to read and to build
            for (let a = c0 + box[0]; ok && a <= c0 + box[2]; a++) for (const q of R) { const o = holes.get(key(a, q)); if (o && o.kind === 'part') { cost += 1.6; break; } }
            if (ok && (!best || cost < best.cost - 1e-9)) best = { cost, c0, r, legs, box };
          }
        }
      }
      if (!best) return null;
      const p = { kind: 'part', comps: [c], comp: c, big, legs: [], box: [best.c0 + best.box[0], best.r + best.box[1], best.c0 + best.box[2], best.r + best.box[3]] };
      for (let a = p.box[0]; a <= p.box[2]; a++) for (let b = p.box[1]; b <= p.box[3]; b++) holes.set(key(a, b), p);
      best.legs.forEach(([dx], k) => { claim(best.c0 + dx, best.r, nets[k], [c, k], p); p.legs.push({ col: best.c0 + dx, row: best.r, net: nets[k] }); });
      placed.push(p); edge = Math.max(edge, best.c0 + best.box[2] + 1);
    }

    // ---- wires ----
    const wires = [];
    const railHole = (side, sign, near) => {
      const r = RAILS[side][sign];
      for (let d = 0; d < cols; d++) for (const c of [near + d, near - d]) if (c >= 1 && c <= cols && c % 6 !== 0 && !holes.has(key(c, r))) return [c, r];
      return null;
    };
    const take = (s, toward) => {   // the free hole of a strip nearest to where the wire is going
      const f = free(s.col, s.side); if (!f.length) return null;
      const r = f.sort((a, b) => Math.abs(a - toward) - Math.abs(b - toward))[0];
      holes.set(key(s.col, r), 'wire'); s.links++;
      return [s.col, r];
    };
    const spare = (near, net) => {  // an empty strip, for nets that need one more meeting point
      for (let d = 0; d < cols; d++) for (const side of ['top', 'bot']) for (const c of [near + d, near - d]) if (c >= 1 && c <= cols && !stripAt(c, side) && free(c, side).length === 5) { const s = { col: c, side, net, pins: [], links: 0 }; strips.set(`${c},${side}`, s); return s; }
      return null;
    };
    const used = { top: { '+': false, '-': false }, bot: { '+': false, '-': false } };
    const nets = new Set([...strips.values()].filter((s) => !s.dead).map((s) => s.net));
    const offPins = [];
    for (const c of off) c.pins.forEach((p, k) => { offPins.push({ c, k, net: netOf(p) }); nets.add(netOf(p)); });
    [...extra.keys()].forEach((net) => { offPins.push({ extra: net, k: 0, net }); nets.add(net); });
    if (extra.size) offPins.push({ extra: GND, k: 1, net: GND });

    for (const net of nets) {
      const S = [...strips.values()].filter((s) => s.net === net && !s.dead && !(s.twin && !s.pins.length)), sign = railOf(net);
      if (sign) {
        for (const s of S) {
          const y = RAILS[s.side][sign], a = take(s, y), b = a && railHole(s.side, sign, s.col);
          if (!b) return null;
          holes.set(key(...b), 'wire'); used[s.side][sign] = true;
          wires.push({ net, a, b, from: s, to: `rail${sign}` });
        }
        continue;
      }
      // a tree: each strip goes to the nearest one already joined that still has a free hole
      const mine = offPins.filter((o) => o.net === net).length;
      if (!S.length && mine > 1) { const s = spare(3, net); if (!s) return null; S.push(s); }
      const order = S.sort((a, b) => a.col - b.col), joined = [], wait = order.slice();
      if (wait.length) joined.push(wait.splice(wait.reduce((b, s, i) => (free(s.col, s.side).length > free(wait[b].col, wait[b].side).length ? i : b), 0), 1)[0]);
      while (wait.length) {
        let best = null;
        for (const s of wait) for (const j of joined) {
          const room = free(j.col, j.side).length, own = free(s.col, s.side).length;
          if (!room || !own || (room + own <= 2 && wait.length > 1)) continue;
          const d = Math.abs(s.col - j.col) + (s.side === j.side ? 0 : 5);
          if (!best || d < best.d) best = { s, j, d };
        }
        if (!best) { const j = joined.find((q) => free(q.col, q.side).length); const e = j && spare(j.col, net); if (!e) return null; wait.unshift(e); best = { s: e, j }; }
        const { s, j } = best, mid = (r) => (s.side === j.side ? (s.side === 'top' ? 4 : 13) : r === 'top' ? 7 : 10);
        const a = take(s, mid(s.side)), b = take(j, mid(j.side));
        if (!a || !b) return null;
        wires.push({ net, a, b, from: s, to: j });
        joined.push(s); wait.splice(wait.indexOf(s), 1);
      }
    }

    // ---- parts beside the board: supplies on the left, motors, lamps and relays above ----
    const side = [], above = [];
    for (const c of off) (SOURCES.includes(c.type) ? side : above).push({ kind: 'off', comps: [c], comp: c });
    if (extra.size) side.push({ kind: 'off', comps: [], supply: [...extra.entries()] });
    let yy = side.length > 1 ? -2 : 4;
    for (const p of side) { p.w = 7; p.h = p.supply ? 3 + p.supply.length * 1.4 : p.comp.type === 'battery' ? 5 : 4.5; p.x = -9; p.y = yy; yy += p.h + 1.5; }
    const mean = (p) => { const l = [...strips.values()].filter((s) => p.comp.pins.some((q) => netOf(q) === s.net && !railOf(s.net))).map((s) => s.col); return l.length ? l.reduce((a, b) => a + b) / l.length : cols / 2; };
    above.forEach((p) => { p.w = p.comp.type === 'relay' ? 8 : 5; p.h = 5; p.want = mean(p) - p.w / 2; });
    above.sort((a, b) => a.want - b.want);
    let xx = 1; for (const p of above) { p.x = Math.max(xx, p.want); p.y = -8.5; xx = p.x + p.w + 1.5; }
    const terminal = (p, k) => {
      if (p.supply) return [p.x + p.w, p.y + 1.6 + k * 1.4];
      if (SOURCES.includes(p.comp.type)) return [p.x + p.w, p.y + p.h * (k === 0 ? 0.32 : 0.68)];
      if (p.comp.type === 'relay') return [p.x + 1 + k * 2, p.y + p.h];
      return [p.x + p.w / 2 + (k ? 0.8 : -0.8), p.y + p.h];
    };
    for (const p of [...side, ...above]) {
      const pins = p.supply ? [...p.supply.map(([net]) => net), GND] : p.comp.pins.map(netOf);
      p.legs = [];
      for (let k = 0; k < pins.length; k++) {
        const net = pins[k], sign = railOf(net), t = terminal(p, k);
        let b, to;
        if (sign) { const s = p.y < 0 || SOURCES.includes(p.comp?.type) || p.supply ? 'top' : 'bot'; b = railHole(s, sign, Math.max(1, Math.round(t[0]))); used[s][sign] = true; to = `rail${sign}`; if (b) holes.set(key(...b), 'wire'); }
        else {
          const S = [...strips.values()].filter((s) => s.net === net && !s.dead && free(s.col, s.side).length);
          let s = S.sort((m, n) => Math.abs(m.col - t[0]) + (m.side === 'top' ? 0 : 6) - Math.abs(n.col - t[0]) - (n.side === 'top' ? 0 : 6))[0];
          if (!s) {
            // full (or not on the board at all): give the net another strip, joined to the rest
            const old = [...strips.values()].find((q) => q.net === net && !q.dead);
            if (old) return null;
            s = spare(Math.max(2, Math.round(t[0])), net); if (!s) return null;
          }
          b = take(s, -5); to = s;
        }
        if (!b) return null;
        const w = { net, a: t, b, from: { term: p, k }, to, lead: true, pin: p.comp ? [p.comp, k] : null };
        wires.push(w); p.legs.push({ x: t[0], y: t[1], net });
      }
      placed.push(p);
    }
    // both pairs of rails are one supply: join them on the right if the lower pair is in use
    for (const sign of ['+', '-']) if (used.bot[sign] && (used.top[sign] || off.length || extra.size)) {
      const c = sign === '+' ? cols - 1 : cols, a = [c, RAILS.top[sign]], b = [c, RAILS.bot[sign]];
      if (holes.has(key(...a)) || holes.has(key(...b))) return null;
      wires.push({ net: sign === '+' ? plus : GND, a, b, from: `rail${sign}`, to: `rail${sign}b`, tie: true });
      used.tie = { ...(used.tie || {}), [sign]: true };
    }
    for (const w of wires) if (w.to === 'rail+' || w.to === 'rail-') if (w.b[1] > 9) w.to += 'b';
    return { cols, placed, strips, wires, notes, plus, gnd: GND, netOf, railOf, extra };
  }
}

// Does the finished board connect exactly what the schematic says? Used by check.mjs and in tests.
export function verifyBoard(comps, plan) {
  const up = new Map(), find = (a) => { while (up.get(a) !== a) a = up.get(a); return a; };
  const node = (a) => { if (!up.has(a)) up.set(a, a); return a; }, join = (a, b) => up.set(find(node(a)), find(node(b)));
  const hole = ([c, r]) => (r === 0 || r === 1 ? `R${r}` : r >= 16 ? `R${r}` : `S${c},${r < 9 ? 't' : 'b'}`);
  const problems = [], seen = new Map(), usedHoles = new Set();
  const at = new Map();   // part pin -> board node
  const use = (c, r, what) => { const k = `${c},${r}`; if (usedHoles.has(k)) problems.push(`hole ${k} used twice (${what})`); usedHoles.add(k); };
  for (const p of plan.placed) {
    if (p.kind === 'off') continue;
    p.legs.forEach((l, i) => {
      use(l.col, l.row, 'leg'); node(hole([l.col, l.row]));
      if (p.kind === 'part') at.set(`${p.comp.id}.${i}`, hole([l.col, l.row]));
      else { const o = p.chip.owner.get(l.pin); if (o) at.set(`${o[0].id}.${o[1]}`, hole([l.col, l.row])); }
    });
    if (p.kind === 'button') { join(hole([p.legs[0].col, p.legs[0].row]), hole([p.legs[3].col, p.legs[3].row])); join(hole([p.legs[1].col, p.legs[1].row]), hole([p.legs[2].col, p.legs[2].row])); }
  }
  for (const w of plan.wires) {
    use(...w.b, 'wire');
    if (w.lead) { if (w.pin) { at.set(`${w.pin[0].id}.${w.pin[1]}`, node(`T${w.pin[0].id}.${w.pin[1]}`)); join(`T${w.pin[0].id}.${w.pin[1]}`, hole(w.b)); } } else { use(...w.a, 'wire'); join(hole(w.a), hole(w.b)); }
  }
  for (const c of comps) if (c.type !== 'ground' && c.pins) c.pins.forEach((name, k) => {
    const n = at.get(`${c.id}.${k}`), net = plan.netOf(name);
    if (!n) { problems.push(`${c.id} pin ${k + 1} is not on the board`); return; }
    const root = find(n);
    for (const [other, r] of seen) if (r === root && other !== net) problems.push(`nets ${other} and ${net} are shorted`);
    if (seen.has(net) && find(seen.get(net)) !== root) problems.push(`net ${net} is not fully connected (${c.id})`);
    if (!seen.has(net)) seen.set(net, root);
  });
  return [...new Set(problems)];
}

// ---------------------------------------------------------------------------------------------------------------------
const P = 15;   // px per pitch
const BAND = ['#1c1c1c', '#7a4a21', '#c9302c', '#e6781e', '#e9c62a', '#3a9a4b', '#2f62c4', '#8a4bb8', '#8d8d8d', '#f2f2f2'];
const LED = { red: '#e5342c', green: '#24b35a', yellow: '#e8b90c', blue: '#2f74f0', white: '#f4f6f8', orange: '#f07a1c' };
const WIRE = ['#e0a800', '#1f9d55', '#2b6fd6', '#e2711d', '#8e44ad', '#0e9aa7', '#9a6a3a', '#d6538f', '#6f7d8c'];
const RAILC = { '+': '#cf2e2e', '-': '#23272e' };

function bands(ohms) {
  if (!(ohms > 0)) return [0, 0, 0];
  let e = Math.floor(Math.log10(ohms)) - 1, m = Math.round(ohms / 10 ** e);
  if (m >= 100) { m = Math.round(m / 10); e++; }
  return [Math.floor(m / 10), m % 10, e];
}
const capCode = (f) => { const p = Math.round(f * 1e12); if (p < 100) return String(p); const e = Math.floor(Math.log10(p)) - 1; return `${Math.round(p / 10 ** e)}${e}`; };
export const holeName = ([c, r]) => (r === 0 || r === 16 ? 'the + rail' : r === 1 || r === 17 ? 'the − rail' : `${ROWS[r]}${c}`);

export function drawBoard(plan, { el, parent, fmt, onPart, onNet, onSwitch, onButton }) {
  const X = (c) => c * P, Y = (r) => r * P;
  const root = el('g', { class: 'bb' }, parent);
  const base = el('g', {}, root), glowG = el('g', {}, root), partsG = el('g', {}, root), wiresG = el('g', { class: 'bb-wires' }, root), textG = el('g', { class: 'bb-text' }, root);
  const N = plan.cols, live = [], partEls = new Map(), netEls = new Map();
  const R = (g, x, y, w, h, a = {}) => el('rect', { x, y, width: w, height: h, ...a }, g);
  const C = (g, x, y, r, a = {}) => el('circle', { cx: x, cy: y, r, ...a }, g);
  const L = (g, d, a = {}) => el('path', { d, fill: 'none', ...a }, g);
  const T = (g, x, y, s, a = {}) => { const t = el('text', { x, y, 'text-anchor': 'middle', ...a }, g); t.textContent = s; return t; };

  // ---- the board itself: one rectangle, and all the holes as a single path ----
  R(base, X(0) - 6, Y(-1) - 2, X(N + 1) + 12, Y(19) + 4, { rx: 7, class: 'bb-board' });
  R(base, X(0) - 6, Y(8.5) - 5, X(N + 1) + 12, 10, { class: 'bb-gap' });
  for (const s of ['top', 'bot']) for (const sign of ['+', '-']) {
    const r = RAILS[s][sign], y = Y(r) + (sign === '+' ? -8 : 8);
    L(base, `M${X(1) - 5} ${y}H${X(N) + 5}`, { stroke: RAILC[sign] === '#23272e' ? '#2f62c4' : RAILC[sign], 'stroke-width': 1.4, opacity: 0.75 });
    T(base, X(0) + 3, Y(r) + 4, sign === '+' ? '+' : '−', { class: 'bb-sign', fill: sign === '+' ? '#cf2e2e' : '#2f62c4' });
  }
  let d = '';
  const hole = (c, r) => { d += `M${X(c) - 2.6} ${Y(r) - 2.6}h5.2v5.2h-5.2z`; };
  for (let c = 1; c <= N; c++) { [...TOP, ...BOT].forEach((r) => hole(c, r)); if (c % 6 !== 0) [0, 1, 16, 17].forEach((r) => hole(c, r)); }
  L(base, d, { class: 'bb-holes' });
  for (let c = 1; c <= N; c++) if (c === 1 || c % 5 === 0) { T(base, X(c), Y(2) + 5, c, { class: 'bb-num' }); T(base, X(c), Y(15) + 5, c, { class: 'bb-num' }); }
  for (const r in ROWS) { T(base, X(0) + 3, Y(+r) + 3, ROWS[r], { class: 'bb-num' }); T(base, X(N + 1) - 3, Y(+r) + 3, ROWS[r], { class: 'bb-num' }); }
  // strips light up when their net is picked
  const stripBar = (s) => { const [a, b] = s.side === 'top' ? [3, 7] : [10, 14]; return R(glowG, X(s.col) - 6, Y(a) - 6, 12, Y(b - a) + 12, { rx: 5, class: 'bb-strip' }); };
  const note = (net, e) => { if (!netEls.has(net)) netEls.set(net, []); netEls.get(net).push(e); };
  for (const s of plan.strips.values()) if (!s.dead) note(s.net, stripBar(s));
  for (const sign of ['+', '-']) for (const s of ['top', 'bot']) { const net = sign === '+' ? plan.plus : GND; if (net) note(net, R(glowG, X(1) - 6, Y(RAILS[s][sign]) - 6, X(N - 1) + 12, 12, { rx: 5, class: 'bb-strip' })); }

  // ---- parts ----
  const metal = { stroke: '#a7adb5', 'stroke-width': 2.4, 'stroke-linecap': 'round' };
  const group = (comps, cls = '') => {
    const g = el('g', { class: `bb-part ${cls}` }, partsG);
    comps.forEach((c) => { if (!partEls.has(c)) partEls.set(c, []); partEls.get(c).push(g); });
    return g;
  };
  const tap = (g, c) => g.addEventListener('click', (e) => { e.stopPropagation(); onPart(c); });
  const label = (x, y, s, c) => { const t = T(textG, x, y, s, { class: 'bb-label' }); if (c) { partEls.get(c).push(t); } return t; };

  for (const p of plan.placed) {
    if (p.kind === 'chip' || p.kind === 'seven') {
      const g = group(p.comps, 'bb-ic'), x0 = X(p.x) - 6, w = (p.wide - 1) * P + 12;
      p.legs.forEach((l) => R(g, X(l.col) - 2.5, Y(l.row) - (l.row === p.hi ? 3 : 7), 5, 10, { fill: '#b9bec5' }));
      const y0 = Y(p.hi) + 5, hh = Y(p.lo) - Y(p.hi) - 10;
      if (p.kind === 'seven') {
        const c = p.comps[0], cx = x0 + w / 2, cy = Y((p.hi + p.lo) / 2);
        R(g, x0 - 2, y0 - 4, w + 4, hh + 8, { rx: 3, fill: '#22252b' });
        const S = { a: 'M-13-28H13', b: 'M16-25V-3', c: 'M16 3V25', d: 'M-13 28H13', e: 'M-16 3V25', f: 'M-16-25V-3', g: 'M-13 0H13' };
        const gg = el('g', { transform: `translate(${cx} ${cy}) skewX(-6)` }, g);
        const segs = 'abcdefg'.split('').map((k) => L(gg, S[k], { class: 'bb-seg' }));
        live.push((sim) => { const I = sim.pinCurrents(c); segs.forEach((s, i) => on(s, 'on', I[i] > 0.5e-3)); });
        label(cx, y0 - 8, c.label || c.id, c); tap(g, c);
      } else {
        R(g, x0, y0, w, hh, { rx: 2.5, fill: '#2a2d33' });
        L(g, `M${x0} ${y0 + hh / 2 - 5}a5 5 0 0 1 0 10`, { fill: '#17191d' });
        C(g, x0 + 7, y0 + hh - 6, 1.8, { fill: '#6d737c' });
        T(g, x0 + w / 2 + 2, y0 + hh / 2 + 1, p.chip.name, { class: 'bb-chipname' });
        T(g, x0 + w / 2 + 2, y0 + hh / 2 + 12, p.comps.map((c) => c.label || c.id).join(' '), { class: 'bb-chipid' });
        const list = p.comps; let i = 0;
        g.addEventListener('click', (e) => { e.stopPropagation(); onPart(list[i++ % list.length]); });
      }
      continue;
    }
    if (p.kind === 'button') {
      const c = p.comps[0], g = group(p.comps, 'bb-btn'), cx = X(p.x + 1), cy = Y(8.5);
      p.legs.forEach((l) => R(g, X(l.col) - 2.5, Y(l.row) - (l.row === 7 ? 3 : 7), 5, 10, { fill: '#b9bec5' }));
      R(g, cx - 21, cy - 19, 42, 38, { rx: 4, fill: '#3a3e45' });
      const cap = C(g, cx, cy, 11, { fill: '#c23b33', stroke: '#8f2a24', 'stroke-width': 1 });
      live.push(() => attr(cap, 'r', c.closed ? 9.5 : 11));
      label(cx, cy - 23, c.label || c.id, c); onButton(g, c); tap(g, c);
      continue;
    }
    if (p.kind === 'part') { drawPart(p); continue; }
    drawOff(p);
  }

  function drawPart(p) {
    const c = p.comp, g = group([c], `bb-${c.type}`), [a, b] = p.legs, y = Y(a.row);
    const xs = p.legs.map((l) => X(l.col)), x0 = Math.min(...xs), x1 = Math.max(...xs), mx = (x0 + x1) / 2, my = Y((p.box[1] + p.box[3]) / 2);
    const left = a.col < b.col;     // is pin 1 on the left?
    const legs = () => p.legs.forEach((l) => L(g, `M${X(l.col)} ${y}L${mx + (X(l.col) - mx) * 0.5} ${my}`, metal));
    let ly = y - 9;
    switch (c.type) {
      case 'resistor': {
        L(g, `M${x0} ${y}H${x1}`, metal);
        R(g, mx - 19, y - 5, 38, 10, { rx: 4.5, fill: '#dcc190', stroke: '#b89a63', 'stroke-width': 0.8 });
        const strip = [0, 1, 2].map((i) => R(g, mx - 13 + i * 7, y - 5, 3.6, 10, {})); R(g, mx + 11, y - 5, 3, 10, { fill: '#b8902f' });
        live.push(() => { const bd = bands(c.R); strip.forEach((s, i) => attr(s, 'fill', i === 2 && bd[2] < 0 ? '#b8902f' : BAND[Math.min(9, Math.max(0, bd[i]))])); });
        break;
      }
      case 'diode': case 'zener': {
        L(g, `M${x0} ${y}H${x1}`, metal);
        R(g, mx - 13, y - 5, 26, 10, { rx: 2, fill: c.type === 'zener' ? '#c8703a' : '#2b2e34' });
        R(g, left ? mx + 6 : mx - 10, y - 5, 4, 10, { fill: c.type === 'zener' ? '#1f2126' : '#d9dde2' });
        break;
      }
      case 'inductor':
        L(g, `M${x0} ${y}H${x1}`, metal); R(g, mx - 18, y - 6, 36, 12, { rx: 6, fill: '#5f8f63' });
        for (let i = 0; i < 6; i++) L(g, `M${mx - 13 + i * 5} ${y - 6}v12`, { stroke: '#b5713a', 'stroke-width': 2 });
        break;
      case 'capacitor':
        if (p.big) {
          legs(); C(g, mx, my, 14, { fill: '#26415f', stroke: '#1a2d43' }); C(g, mx, my, 10.5, { fill: '#aeb6bf' });
          L(g, `M${mx - 6} ${my}h12M${mx} ${my - 6}v12`, { stroke: '#8b949e', 'stroke-width': 1 });
          // the pale stripe marks the minus leg
          L(g, left ? `M${mx + 10} ${my - 9.5}A14 14 0 0 1 ${mx + 10} ${my + 9.5}` : `M${mx - 10} ${my - 9.5}A14 14 0 0 0 ${mx - 10} ${my + 9.5}`, { stroke: '#dfe5ec', 'stroke-width': 3 });
          ly = my - 17;
        } else {
          legs(); R(g, mx - 13, y - 5.5, 26, 11, { rx: 5.5, fill: '#d98a2b', stroke: '#a96514', 'stroke-width': 0.8 });
          const t = T(g, mx, y + 3, '', { class: 'bb-code' }); live.push(() => txt(t, capCode(c.C ?? parseValue(c.value, 0))));
        }
        break;
      case 'led': {
        legs();
        const col = LED[String(c.color || 'red').toLowerCase()] || LED.red;
        c.boardGlow = C(g, mx, my, 27, { fill: col, class: 'bb-glow' });
        C(g, mx, my, 12.5, { fill: col, 'fill-opacity': 0.45, stroke: col, 'stroke-width': 1.4 });
        const core = C(g, mx, my, 9, { fill: col });
        L(g, left ? `M${mx + 11.5} ${my - 6}v12` : `M${mx - 11.5} ${my - 6}v12`, { stroke: '#5b616b', 'stroke-width': 2 });   // flat side = cathode
        live.push((sim) => { const k = Math.min(1, Math.max(0, (sim.pinCurrents(c)[0] || 0) / 0.015)); attr(core, 'fill-opacity', (0.25 + k * 0.75).toFixed(2)); attr(c.boardGlow, 'opacity', (k * 0.42).toFixed(2)); });
        ly = my - 17; break;
      }
      case 'switch': {
        R(g, x0 - 7, my - 9, x1 - x0 + 14, 18, { rx: 2.5, fill: '#c5cad1', stroke: '#8d949e', 'stroke-width': 0.8 });
        R(g, x0 + 1, my - 5, x1 - x0 - 2, 10, { rx: 1.5, fill: '#2a2d33' });
        const knob = R(g, x0 + 2, my - 4, 12, 8, { rx: 1.2, fill: '#f0f2f5' });
        p.legs.forEach((l) => C(g, X(l.col), y, 2.2, { fill: '#a7adb5' }));
        live.push(() => attr(knob, 'x', c.closed ? x1 - 14 : x0 + 2));
        ly = my - 12;
        g.addEventListener('click', () => onSwitch(c)); break;
      }
      case 'buzzer': {
        C(g, mx, my, 21, { fill: '#23262b', stroke: '#111', 'stroke-width': 1 }); C(g, mx, my, 5, { fill: '#050506' }); T(g, left ? mx - 13 : mx + 13, my + 4, '+', { fill: '#e8ebef', class: 'bb-code' });
        const ring = C(g, mx, my, 24, { fill: 'none', stroke: '#0e9aa7', 'stroke-width': 2, opacity: 0 });
        live.push((sim) => attr(ring, 'opacity', Math.min(1, Math.abs(sim.pinCurrents(c)[0]) / 0.02).toFixed(2)));
        ly = my - 26; break;
      }
      case 'pot': {
        p.legs.forEach((l) => L(g, `M${X(l.col)} ${y}V${my}`, metal));
        R(g, mx - 21, my - 20, 42, 40, { rx: 3, fill: '#2c63b8', stroke: '#1d4a90', 'stroke-width': 0.8 }); C(g, mx, my, 12, { fill: '#eef1f5', stroke: '#b9c1cc' });
        const k = L(g, 'M0 0V-10', { stroke: '#2b2f36', 'stroke-width': 3, 'stroke-linecap': 'round' });
        live.push(() => attr(k, 'transform', `translate(${mx} ${my}) rotate(${(-135 + 270 * (c.pos ?? 0.5)).toFixed(0)})`));
        ly = my - 24; break;
      }
      default: {   // small transistor, seen from above: a D shape, flat side at the legs
        const up = my < y ? -1 : 1;
        p.legs.forEach((l) => L(g, `M${X(l.col)} ${y}L${mx + (X(l.col) - mx) * 0.6} ${my}`, metal));
        L(g, `M${mx - 17} ${y - up * 1}H${mx + 17}V${y + up * 6}A17 15 0 0 ${up < 0 ? 0 : 1} ${mx - 17} ${y + up * 6}Z`, { fill: '#2a2d33', stroke: '#15171a', 'stroke-width': 0.8 });
        const names = c.type === 'nmos' ? 'DGS' : 'CBE';
        p.legs.forEach((l, i) => T(g, X(l.col), y + up * 6 + 3, names[i], { class: 'bb-leg' }));
        ly = up < 0 ? my - 12 : y - 8;
      }
    }
    label(mx, ly, c.label || c.id, c); tap(g, c);
  }

  function drawOff(p) {
    const x = X(p.x), y = Y(p.y), w = p.w * P, hh = p.h * P, c = p.comp;
    const g = c ? group([c], `bb-off bb-${c.type}`) : el('g', { class: 'bb-part bb-off' }, partsG);
    if (p.supply) {
      R(g, x, y, w, hh, { rx: 4, fill: '#39404a' }); T(g, x + w / 2 - 6, y + 14, 'bench supply', { class: 'bb-offt' });
      p.legs.forEach((l, k) => { C(g, X(l.x) - 6, Y(l.y), 4, { fill: k < p.supply.length ? '#cf2e2e' : '#111' }); T(g, X(l.x) - 15, Y(l.y) + 4, k < p.supply.length ? p.supply[k][0].replace(' supply', '') : 'GND', { class: 'bb-offt', 'text-anchor': 'end' }); });
      return;
    }
    const cx = x + w / 2, cy = y + hh / 2, name = `${c.label || c.id}`;
    if (c.type === 'battery') {
      const v = parseValue(c.value, 9);
      R(g, x, y, w - 8, hh, { rx: 5, fill: '#24272d' }); R(g, x + 34, y, w - 42, hh, { rx: 0, fill: '#c98f2d' }); R(g, w + x - 13, y + 2, 5, hh - 4, { rx: 2, fill: '#24272d' });
      R(g, X(p.legs[0].x) - 8, Y(p.legs[0].y) - 5, 8, 10, { fill: '#c7ccd3' }); R(g, X(p.legs[1].x) - 8, Y(p.legs[1].y) - 5, 8, 10, { fill: '#c7ccd3' });
      T(g, x + 62, cy + 6, `${+v.toFixed(2)} V`, { class: 'bb-big' }); T(g, x + w - 19, Y(p.legs[0].y) + 4, '+', { class: 'bb-big' }); T(g, x + w - 19, Y(p.legs[1].y) + 4, '−', { class: 'bb-big' });
    } else if (SOURCES.includes(c.type)) {
      R(g, x, y, w, hh, { rx: 4, fill: '#39404a' }); R(g, x + 8, y + 18, w - 40, 24, { rx: 2, fill: '#bfe3d0' });
      const wave = { dc: 'M0 0H40', ac: 'M0 0c7-14 13-14 20 0s13 14 20 0', clock: 'M0 6V-6H10V6H20V-6H30V6H40' }[c.type];
      L(g, wave, { transform: `translate(${x + 14} ${y + 30})`, stroke: '#1d4a3a', 'stroke-width': 1.6 });
      T(g, x + w / 2 - 6, y + 13, c.type === 'dc' ? 'power supply' : 'signal source', { class: 'bb-offt' }); T(g, x + 34, y + hh - 9, fmt(parseValue(c.value, 5), 'V'), { class: 'bb-offt' });
      p.legs.forEach((l, k) => C(g, X(l.x) - 7, Y(l.y), 4.5, { fill: k ? '#111' : '#cf2e2e', stroke: '#d6dae0', 'stroke-width': 1 }));
    } else if (c.type === 'motor') {
      p.legs.forEach((l) => R(g, X(l.x) - 2.5, Y(l.y) - 9, 5, 9, { fill: '#c89b4a' }));
      C(g, cx, cy, 30, { fill: '#c2c8d0', stroke: '#8d949e', 'stroke-width': 1.4 }); C(g, cx, cy, 24, { fill: 'none', stroke: '#9aa2ac' });
      const fan = L(g, 'M0 0C-5-9-5-18 0-22 5-18 5-9 0 0ZM0 0C10-3 18 3 19 11 11 13 4 8 0 0ZM0 0C-3 9-11 14-19 11-18 3-10-3 0 0Z', { fill: '#3b78d8' });
      live.push(() => attr(fan, 'transform', `translate(${cx} ${cy}) rotate(${(((c.st.angle || 0) * 57.3) % 360).toFixed(1)})`));
    } else if (c.type === 'lamp') {
      const glow = C(g, cx, cy - 6, 44, { fill: '#ffd76a', class: 'bb-glow' });
      R(g, cx - 13, cy + 14, 26, 22, { rx: 3, fill: '#8d949e' });
      const bulb = C(g, cx, cy - 6, 23, { fill: '#fff3c4', 'fill-opacity': 0.35, stroke: '#a7adb5', 'stroke-width': 1.2 });
      const fil = L(g, `M${cx - 7} ${cy + 14}L${cx - 6} ${cy - 5}l3-5 3 5 3-5 3 5L${cx + 7} ${cy + 14}`, { stroke: '#8a6a2a', 'stroke-width': 1.4 });
      live.push((sim) => { const i = sim.pinCurrents(c)[0] || 0, k = Math.min(1, (i * i * c.R) / (c.rated || 1)); attr(glow, 'opacity', (k * 0.5).toFixed(2)); attr(bulb, 'fill-opacity', (0.3 + 0.7 * k).toFixed(2)); attr(fil, 'stroke', k > 0.05 ? '#ff9d1c' : '#8a6a2a'); });
    } else if (c.type === 'relay') {
      R(g, x, y, w, hh, { rx: 3, fill: '#1c6b4a' }); R(g, x + 10, y + 12, 56, 34, { rx: 2, fill: '#2f74c8' }); T(g, x + 38, y + 33, 'RELAY', { class: 'bb-offt' });
      const lamp = C(g, x + w - 24, y + 26, 5, {}); live.push(() => attr(lamp, 'fill', c.st.on ? '#ff4b3e' : '#5a2a26'));
      ['coil +', 'coil −', 'COM', 'NO'].forEach((s, k) => { R(g, X(p.legs[k].x) - 9, y + hh - 12, 18, 12, { fill: '#2b7de0' }); C(g, X(p.legs[k].x), y + hh - 6, 3.4, { fill: '#cfd5dc' }); T(g, X(p.legs[k].x), y + hh - 15, s, { class: 'bb-leg' }); });
    }
    label(cx, y - 6, name, c).classList.add('off'); tap(g, c);
  }

  // ---- wires ----
  const colour = new Map([[GND, RAILC['-']], [plan.plus, RAILC['+']]]); let ci = 0;
  const wires = plan.wires.map((w, i) => {
    if (!colour.has(w.net)) colour.set(w.net, WIRE[ci++ % WIRE.length]);
    const [x1, y1] = [X(w.a[0]), Y(w.a[1])], [x2, y2] = [X(w.b[0]), Y(w.b[1])], dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    let c1, c2;
    if (w.lead) { const down = Math.abs(w.a[1] - w.from.term.y - w.from.term.h) < 0.01; c1 = down ? [x1, y1 + Math.min(70, len * 0.5)] : [x1 + Math.min(80, len * 0.45), y1]; c2 = [x2, y2 - Math.min(60, len * 0.4)]; }
    else if (w.tie) { c1 = [x1 + 16, y1 + len * 0.2]; c2 = [x2 + 16, y2 - len * 0.2]; }
    else { const k = Math.min(26, len * 0.16) * (i % 2 ? 1 : -1) * (Math.abs(dx) < 2 ? 0.25 : 1), nx = -dy / len, ny = dx / len; c1 = [x1 + dx * 0.3 + nx * k, y1 + dy * 0.3 + ny * k]; c2 = [x1 + dx * 0.7 + nx * k, y1 + dy * 0.7 + ny * k]; }
    const dd = `M${x1} ${y1}C${c1.map((v) => v.toFixed(1))} ${c2.map((v) => v.toFixed(1))} ${x2} ${y2}`;
    const g = el('g', { class: 'bb-wire' }, wiresG), col = colour.get(w.net);
    L(g, dd, { class: 'bb-wire-hit' }); L(g, dd, { class: 'bb-wire-edge' }); L(g, dd, { class: 'bb-wire-core', stroke: col });
    if (!w.lead) C(g, x1, y1, 3.2, { fill: col, class: 'bb-end' }); C(g, x2, y2, 3.2, { fill: col, class: 'bb-end' });
    g.addEventListener('click', (e) => { e.stopPropagation(); onNet(w.net); });
    note(w.net, g);
    const pts = []; for (let q = 0; q <= 16; q++) { const t = q / 16, u = 1 - t; pts.push([u * u * u * x1 + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * x2, u * u * u * y1 + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * y2]); }
    let sum = 0; for (let q = 1; q < pts.length; q++) sum += Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]);
    return { ...w, g, colour: col, pts, len: sum, phase: 0, dots: [], I: 0 };
  });

  // ---- how much current each wire carries: every net is a tree of strips and rails, so add up the pins beyond it ----
  const flow = [];
  for (const net of new Set(wires.map((w) => w.net))) {
    const mine = wires.filter((w) => w.net === net), nodes = new Map();
    const id = (n) => n.term ? n : n;     // strips and rails are used as they are; terminals are unique per wire
    const get = (n) => { n = id(n); if (!nodes.has(n)) nodes.set(n, { pins: [], links: [] }); return nodes.get(n); };
    for (const w of mine) { get(w.from).links.push([w, w.to, 1]); get(w.to).links.push([w, w.from, -1]); if (w.pin) get(w.from).pins.push(w.pin); }
    for (const [n, v] of nodes) if (n.pins) v.pins.push(...n.pins);
    const seen = new Set(), walk = (n) => { seen.add(n); const v = nodes.get(n), kids = []; for (const [w, o, dir] of v.links) if (!seen.has(o)) kids.push([w, dir, walk(o)]); return { pins: v.pins, kids }; };
    for (const n of nodes.keys()) if (!seen.has(n)) flow.push(walk(n));
  }
  // returns the current pushed out of this branch by its part pins
  function solve(t, sim) {
    let sum = 0;
    for (const [c, k] of t.pins) sum -= sim.pinCurrents(c)[k] || 0;
    for (const [w, dir, kid] of t.kids) { const out = solve(kid, sim); w.I = -out * dir; sum += out; }
    return sum;
  }

  function attr(e, k, v) { if (e[`_${k}`] !== v) { e[`_${k}`] = v; e.setAttribute(k, v); } }
  function txt(e, s) { if (e._t !== s) e.textContent = e._t = s; }
  function on(e, k, v) { if (e._on !== v) { e._on = v; e.classList.toggle(k, v); } }

  // ---- the build, step by step ----
  const say = (p) => {
    if (p.kind === 'chip') return { t: `${p.chip.name} (${p.comps.map((c) => c.label || c.id).join(', ')}) across the gap, dot at the bottom left in e${p.x}`, c: p.comps[0] };
    if (p.kind === 'seven') return { t: `Display ${p.comps[0].id} across the gap, columns ${p.x} to ${p.x + 4}`, c: p.comps[0] };
    if (p.kind === 'button') return { t: `Button ${p.comps[0].id} across the gap, columns ${p.x} and ${p.x + 2}`, c: p.comps[0] };
    const c = p.comp, at = p.legs.map((l) => holeName([l.col, l.row]));
    const what = { led: ['long leg', 'short leg'], diode: ['plain end', 'banded end'], zener: ['plain end', 'banded end'], pot: ['end', 'middle', 'end'], npn: ['collector', 'base', 'emitter'], pnp: ['collector', 'base', 'emitter'], nmos: ['drain', 'gate', 'source'], buzzer: ['+', '−'] }[c.type] || (p.big ? ['+', '− (stripe)'] : null);
    return { t: `${c.name || c.id}: ${what ? at.map((h, i) => `${what[i]} in ${h}`).join(', ') : `between ${at.join(' and ')}`}`, c };
  };
  const steps = [
    ...plan.placed.filter((p) => p.kind !== 'off').map(say),
    ...wires.filter((w) => !w.lead).map((w) => ({ t: w.tie ? `Join the two ${w.from === 'rail+' ? '+' : '−'} rails` : `Wire from ${holeName(w.a)} to ${holeName(w.b)}`, w })),
    ...wires.filter((w) => w.lead).sort((a, b) => SOURCES.includes(a.pin?.[0].type) - SOURCES.includes(b.pin?.[0].type)).map((w) => {
      const c = w.pin?.[0], k = w.from.k;
      const leg = !c ? (k < plan.extra.size ? [...plan.extra.keys()][k] : 'supply ground') : c.type === 'relay' ? `${c.id} ${['coil +', 'coil −', 'COM', 'NO'][k]}` : `${c.name || c.id} ${k ? '−' : '+'}`;
      return { t: `${leg} to ${holeName(w.b)}`, w };
    }),
  ];

  const top = Math.min(-1.4, ...plan.placed.filter((p) => p.kind === 'off').map((p) => p.y - 1.4)), left = plan.placed.some((p) => p.kind === 'off' && p.x < 0) ? -9.6 : -0.6;
  const bottom = Math.max(18.4, ...plan.placed.filter((p) => p.kind === 'off').map((p) => p.y + p.h + 0.5));
  return {
    g: root, wires, steps, notes: plan.notes, colour,
    box: { x0: X(left), y0: Y(top), x1: X(N + 1.6), y1: Y(bottom) },
    update(sim) { for (const f of live) f(sim); for (const t of flow) solve(t, sim); },
    select(c) { root.classList.toggle('picked', !!c); partEls.forEach((l, k) => l.forEach((e) => e.classList.toggle('sel', k === c))); },
    dim(set) { const keep = new Set(); if (set) partEls.forEach((l, k) => { if (set.has(k.id)) l.forEach((e) => keep.add(e)); }); partEls.forEach((l) => l.forEach((e) => e.classList.toggle('dim', !!set && !keep.has(e)))); },
    net(name) { netEls.forEach((l, k) => l.forEach((e) => e.classList.toggle('on', k === name))); wiresG.classList.toggle('dim', name != null); },
    wire(w) { wires.forEach((x) => x.g.classList.toggle('on', x === w)); wiresG.classList.toggle('dim', !!w); },
    netsOf(c) { return c ? c.pins.map(plan.netOf) : []; },
  };
}
