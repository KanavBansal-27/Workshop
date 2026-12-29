// Workshop circuit simulator: modified nodal analysis with Newton iteration and backward-Euler time steps
// (the method SPICE uses), plus event-driven digital parts on the same nets. No DOM: runs in the page and in Node.
//
//   const sim = makeSim(circuitJson);  sim.step(dt);  sim.voltage('n1');  sim.current('R1');  sim.pinCurrents(comp)

export const PIN_NAMES = {
  battery: ['+', '-'], dc: ['+', '-'], ac: ['+', '-'], clock: ['out', 'gnd'],
  resistor: ['a', 'b'], pot: ['a', 'wiper', 'b'], capacitor: ['+', '-'], inductor: ['a', 'b'],
  diode: ['anode', 'cathode'], led: ['anode', 'cathode'], zener: ['anode', 'cathode'],
  switch: ['a', 'b'], pushbutton: ['a', 'b'], lamp: ['a', 'b'], motor: ['+', '-'], buzzer: ['+', '-'],
  npn: ['c', 'b', 'e'], pnp: ['c', 'b', 'e'], nmos: ['d', 'g', 's'],
  opamp: ['in+', 'in-', 'out'], timer555: ['gnd', 'trig', 'out', 'reset', 'ctrl', 'thr', 'dis', 'vcc'],
  and: ['a', 'b', 'out'], or: ['a', 'b', 'out'], nand: ['a', 'b', 'out'], nor: ['a', 'b', 'out'], xor: ['a', 'b', 'out'], xnor: ['a', 'b', 'out'],
  not: ['a', 'out'], dff: ['d', 'clk', 'q', 'qn'], counter: ['clk', 'q0', 'q1', 'q2', 'q3'],
  sevenseg: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'com'], relay: ['coil+', 'coil-', 'com', 'no'], ground: ['gnd'],
};
const ALIASES = { cap: 'capacitor', res: 'resistor', r: 'resistor', c: 'capacitor', l: 'inductor', vsource: 'dc', '555': 'timer555', button: 'pushbutton', potentiometer: 'pot', inverter: 'not', bulb: 'lamp', transistor: 'npn', mosfet: 'nmos', 'op-amp': 'opamp', seg7: 'sevenseg', '7seg': 'sevenseg', gnd: 'ground' };
export const normType = (t) => { const k = String(t || '').toLowerCase().replace(/\s+/g, ''); return ALIASES[k] || k; };
const GROUND = new Set(['gnd', '0', 'ground', 'GND']);
export const isGround = (n) => GROUND.has(String(n)) || String(n).toLowerCase() === 'gnd';

/** "4.7k" -> 4700, "10uF" -> 1e-5, "2.2M" -> 2.2e6, "100n" -> 1e-7, "5V" -> 5. */
export function parseValue(v, dflt = 0) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : dflt;
  if (v == null || v === '') return dflt;
  const m = String(v).trim().replace(/µ/g, 'u').replace(/Ω|ohms?/gi, '').match(/^(-?[\d.]+(?:e-?\d+)?)\s*(meg|[pnumkKMG])?/);
  if (!m) return dflt;
  const mult = { p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, meg: 1e6, M: 1e6, G: 1e9 }[m[2]] ?? 1;
  const n = parseFloat(m[1]) * mult;
  return Number.isFinite(n) ? n : dflt;
}

const VT = 0.025852;
const LED_VF = { red: 1.8, orange: 1.9, yellow: 2.0, green: 2.1, blue: 3.0, white: 3.0, ir: 1.3 };

export function makeSim(def) {
  const logicV = parseValue(def.logic, 5);
  const comps = (def.components || []).map((c, i) => ({ ...c, id: c.id || `X${i + 1}`, type: normType(c.type), pins: (c.pins || []).map(String) }));
  const problems = [];
  // ---------- nets ----------
  const netIndex = new Map();
  const nets = [];
  const node = (name) => {
    if (isGround(name)) return -1;
    if (!netIndex.has(name)) { netIndex.set(name, nets.length); nets.push(name); }
    return netIndex.get(name);
  };
  for (const c of comps) {
    const want = PIN_NAMES[c.type];
    if (!want) { problems.push(`${c.id}: unknown type "${c.type}"`); c.bad = true; continue; }
    if (c.type === 'ground') { c.n = c.pins.map(() => -1); continue; }
    if (c.pins.length !== want.length) { problems.push(`${c.id} (${c.type}) needs ${want.length} pins [${want.join(', ')}], got ${c.pins.length}`); c.bad = true; continue; }
    c.n = c.pins.map(node);
  }
  const live = comps.filter((c) => !c.bad && c.type !== 'ground');
  if (!comps.some((c) => c.pins?.some(isGround))) problems.push('no ground: connect the negative side of the supply to a net called "gnd"');

  // ---------- per-component state ----------
  for (const c of live) {
    const v = (d) => parseValue(c.value, d);
    c.st = {};
    switch (c.type) {
      case 'battery': case 'dc': c.V = v(9); break;
      case 'ac': c.V = v(5); c.freq = parseValue(c.freq, 50); c.offset = parseValue(c.offset, 0); break;
      case 'clock': c.V = v(logicV); c.freq = parseValue(c.freq, 1); c.duty = parseValue(c.duty, 0.5); break;
      case 'resistor': c.R = Math.max(1e-3, v(1000)); break;
      case 'pot': c.R = Math.max(1, v(10000)); c.pos = Math.min(1, Math.max(0, parseValue(c.position, 0.5))); break;
      case 'capacitor': c.C = v(1e-6); c.st.v = parseValue(c.initial, 0); break;
      case 'inductor': c.L = v(1e-3); c.st.i = 0; break;
      case 'diode': c.Is = 1e-14; c.nf = 1; break;
      case 'zener': c.Is = 1e-14; c.nf = 1; c.Vz = v(5.1); break;
      case 'led': { const vf = parseValue(c.vf, LED_VF[String(c.color || 'red').toLowerCase()] ?? 2); c.nf = 2; c.Is = 0.01 / Math.exp(vf / (2 * VT)); break; }
      case 'switch': c.closed = !!c.closed; break;
      case 'pushbutton': c.closed = !!c.pressed; break;
      case 'lamp': c.R = v(60); c.rated = parseValue(c.watts, 0.5); break;
      case 'motor': c.R = v(15); c.st.w = 0; break;
      case 'buzzer': c.R = v(150); break;
      case 'npn': case 'pnp': c.beta = parseValue(c.beta, 100); c.Is = 1e-14; break;
      case 'nmos': c.vth = parseValue(c.vth, 2); c.k = parseValue(c.k, 0.05); break;
      case 'opamp': { const r = Array.isArray(c.rails) ? c.rails.map((x) => parseValue(x)) : [-12, 12]; c.lo = r[0]; c.hi = r[1]; c.A = 1e5; break; }
      case 'timer555': c.st.q = false; break;
      case 'dff': c.st.q = false; c.st.clk = false; break;
      case 'counter': c.st.n = 0; c.st.clk = false; break;
      case 'relay': c.R = parseValue(c.coil, 100); c.st.on = false; break;
      default: break;
    }
    c.out = 0; // digital output level, set each step
  }

  // voltage-source branches get an extra unknown
  const N = nets.length;
  let M = N;
  for (const c of live) if (['battery', 'dc', 'ac', 'clock', 'opamp'].includes(c.type)) c.k = M++;
  const size = M;
  const A = Array.from({ length: size }, () => new Float64Array(size));
  const b = new Float64Array(size);
  let x = new Float64Array(size);
  let t = 0;
  let lastDt = 1e-5;

  const V = (n, xx = x) => (n < 0 ? 0 : xx[n]);
  const stampG = (n1, n2, g) => {
    if (n1 >= 0) A[n1][n1] += g;
    if (n2 >= 0) A[n2][n2] += g;
    if (n1 >= 0 && n2 >= 0) { A[n1][n2] -= g; A[n2][n1] -= g; }
  };
  /** a current source pushing current I from n1 through the part into n2 (i.e. out of node n1, into node n2) */
  const stampI = (n1, n2, I) => { if (n1 >= 0) b[n1] -= I; if (n2 >= 0) b[n2] += I; };
  const stampV = (np, nn, k, val) => {
    if (np >= 0) { A[np][k] += 1; A[k][np] += 1; }
    if (nn >= 0) { A[nn][k] -= 1; A[k][nn] -= 1; }
    b[k] += val;
  };
  /** generic nonlinear device: currents into the device at each terminal I0[k] with Jacobian J[k][m] at voltages V0 */
  const stampNL = (ns, I0, J, V0) => {
    for (let k = 0; k < ns.length; k++) {
      const r = ns[k]; if (r < 0) continue;
      let rhs = -I0[k];
      for (let m = 0; m < ns.length; m++) { rhs += J[k][m] * V0[m]; const cc = ns[m]; if (cc >= 0) A[r][cc] += J[k][m]; }
      b[r] += rhs;
    }
  };
  const lim = (vnew, vold, nVt) => {
    // SPICE-style junction limiting keeps Newton from overshooting into exp() overflow
    const vcrit = nVt * Math.log(nVt / (Math.SQRT2 * 1e-14));
    if (vnew > vcrit && Math.abs(vnew - vold) > 2 * nVt) {
      if (vold > 0) { const a = 1 + (vnew - vold) / nVt; vnew = a > 0 ? vold + nVt * Math.log(a) : vcrit; } else vnew = nVt * Math.log(Math.max(1e-30, vnew / nVt));
    }
    return Math.min(vnew, 5);
  };
  const ex = (v) => Math.exp(Math.min(80, v));

  function diodeI(c, vd) {
    const nVt = c.nf * VT;
    let I = c.Is * (ex(vd / nVt) - 1), G = (c.Is / nVt) * ex(vd / nVt);
    if (c.type === 'zener') { const e = ex((-vd - c.Vz) / VT); I -= c.Is * e * 1e3; G += (c.Is * 1e3 / VT) * e; }
    return [I, G + 1e-12];
  }
  function bjt(c, vbe, vbc) {
    const s = c.type === 'pnp' ? -1 : 1;
    vbe *= s; vbc *= s;
    const ef = ex(vbe / VT), er = ex(vbc / VT), bf = c.beta, br = 1;
    const ic = c.Is * (ef - er) - (c.Is / br) * (er - 1);
    const ib = (c.Is / bf) * (ef - 1) + (c.Is / br) * (er - 1);
    const gF = (c.Is / VT) * ef, gR = (c.Is / VT) * er;
    // derivatives wrt vbe, vbc (in the device's own polarity)
    const dic = [gF, -gR - gR / br], dib = [gF / bf, gR / br];
    return { ic: s * ic, ib: s * ib, dic, dib };
  }
  function mos(vgs, vds, c) {
    let sw = 1;
    if (vds < 0) { sw = -1; vgs = vgs - vds; vds = -vds; }
    const vov = vgs - c.vth;
    let id = 0, gm = 0, gds = 1e-9;
    if (vov > 0) {
      if (vds < vov) { id = c.k * (vov * vds - vds * vds / 2); gm = c.k * vds; gds = c.k * (vov - vds) + 1e-9; }
      else { id = (c.k / 2) * vov * vov * (1 + 0.01 * vds); gm = c.k * vov * (1 + 0.01 * vds); gds = (c.k / 2) * vov * vov * 0.01 + 1e-9; }
    }
    return { id: sw * id, gm, gds, sw };
  }

  const hi = (n) => V(n) > logicV / 2;
  function digital() {
    // digital parts read the last solution and set their outputs for this step (edge-triggered parts remember the clock)
    for (const c of live) {
      const n = c.n;
      switch (c.type) {
        case 'and': c.out = hi(n[0]) && hi(n[1]); break;
        case 'or': c.out = hi(n[0]) || hi(n[1]); break;
        case 'nand': c.out = !(hi(n[0]) && hi(n[1])); break;
        case 'nor': c.out = !(hi(n[0]) || hi(n[1])); break;
        case 'xor': c.out = hi(n[0]) !== hi(n[1]); break;
        case 'xnor': c.out = hi(n[0]) === hi(n[1]); break;
        case 'not': c.out = !hi(n[0]); break;
        case 'dff': { const clk = hi(n[1]); if (clk && !c.st.clk) c.st.q = hi(n[0]); c.st.clk = clk; break; }
        case 'counter': { const clk = hi(n[0]); if (clk && !c.st.clk) c.st.n = (c.st.n + 1) & 15; c.st.clk = clk; break; }
        case 'timer555': {
          const vcc = V(n[7]), vctrl = V(n[4]);
          const thr = V(n[5]), trig = V(n[1]), rst = V(n[3]);
          if (rst < 0.7) c.st.q = false;
          else if (trig < vctrl / 2) c.st.q = true;
          else if (thr > vctrl) c.st.q = false;
          c.st.vcc = vcc;
          break;
        }
        case 'relay': {
          const i = (V(n[0]) - V(n[1])) / c.R;
          const was = c.st.on;
          c.st.on = Math.abs(i) > (was ? 0.012 : 0.02);
          if (c.st.on !== was) c.st.flipped = (c.st.flipped || 0) + 1;
          break;
        }
        default: break;
      }
    }
  }

  function build(dt, xk) {
    for (let i = 0; i < size; i++) { A[i].fill(0); b[i] = 0; }
    for (let i = 0; i < N; i++) A[i][i] += 1e-9;   // gmin: no floating nodes
    for (const c of live) {
      const n = c.n;
      switch (c.type) {
        case 'battery': case 'dc': stampV(n[0], n[1], c.k, c.V); break;
        case 'ac': stampV(n[0], n[1], c.k, c.offset + c.V * Math.sin(2 * Math.PI * c.freq * t)); break;
        case 'clock': stampV(n[0], n[1], c.k, ((t * c.freq) % 1) < c.duty ? c.V : 0); break;
        case 'resistor': case 'lamp': case 'buzzer': stampG(n[0], n[1], 1 / c.R); break;
        case 'motor': stampG(n[0], n[1], 1 / c.R); break;
        case 'pot': { const r1 = Math.max(1, c.R * c.pos), r2 = Math.max(1, c.R * (1 - c.pos)); stampG(n[0], n[1], 1 / r1); stampG(n[1], n[2], 1 / r2); break; }
        case 'capacitor': { const g = c.C / dt; stampG(n[0], n[1], g); stampI(n[1], n[0], g * c.st.v); break; }
        case 'inductor': { const g = dt / c.L; stampG(n[0], n[1], g); stampI(n[0], n[1], c.st.i); break; }
        case 'switch': case 'pushbutton': stampG(n[0], n[1], c.closed ? 100 : 1e-9); break;
        case 'diode': case 'led': case 'zener': {
          const vd = V(n[0], xk) - V(n[1], xk);
          const [I, G] = diodeI(c, vd);
          stampNL([n[0], n[1]], [I, -I], [[G, -G], [-G, G]], [V(n[0], xk), V(n[1], xk)]);
          break;
        }
        case 'npn': case 'pnp': {
          const vc = V(n[0], xk), vb = V(n[1], xk), ve = V(n[2], xk);
          const r = bjt(c, vb - ve, vb - vc);
          // terminal order c, b, e; d(vbe)/d(vc,vb,ve) = (0,1,-1), d(vbc) = (-1,1,0)
          const s = 1;
          const dIc = [-r.dic[1], r.dic[0] + r.dic[1], -r.dic[0]].map((g) => g * s);
          const dIb = [-r.dib[1], r.dib[0] + r.dib[1], -r.dib[0]].map((g) => g * s);
          const dIe = dIc.map((g, i) => -(g + dIb[i]));
          stampNL(n, [r.ic, r.ib, -(r.ic + r.ib)], [dIc, dIb, dIe], [vc, vb, ve]);
          break;
        }
        case 'nmos': {
          const vd = V(n[0], xk), vg = V(n[1], xk), vs = V(n[2], xk);
          const r = mos(vg - vs, vd - vs, c);
          // id into drain; partials wrt (vd, vg, vs)
          let dId;
          if (r.sw > 0) dId = [r.gds, r.gm, -r.gm - r.gds];
          else dId = [r.gm + r.gds, -r.gm, -r.gds];
          stampNL([n[0], n[1], n[2]], [r.id, 0, -r.id], [dId, [0, 0, 0], dId.map((g) => -g)], [vd, vg, vs]);
          stampG(n[0], n[2], 1e-9);
          break;
        }
        case 'opamp': {
          // output = smooth clamp of A(v+ - v-), as a voltage source from out to ground
          const vp = V(n[0], xk), vn = V(n[1], xk);
          const mid = (c.hi + c.lo) / 2, half = Math.max(0.01, (c.hi - c.lo) / 2);
          const th = Math.tanh((c.A * (vp - vn)) / half);
          const f0 = mid + half * th, d = c.A * (1 - th * th);
          // V(out) - d*(vp - vn) = f0 - d*(vp0 - vn0)
          const k = c.k;
          if (n[2] >= 0) { A[n[2]][k] += 1; A[k][n[2]] += 1; }
          if (n[0] >= 0) A[k][n[0]] -= d;
          if (n[1] >= 0) A[k][n[1]] += d;
          b[k] += f0 - d * (vp - vn);
          break;
        }
        case 'and': case 'or': case 'nand': case 'nor': case 'xor': case 'xnor': case 'not': {
          const o = n[n.length - 1];
          stampG(o, -1, 1 / 50); stampI(-1, o, (c.out ? logicV : 0) / 50);
          break;
        }
        case 'dff': {
          stampG(n[2], -1, 1 / 50); stampI(-1, n[2], (c.st.q ? logicV : 0) / 50);
          stampG(n[3], -1, 1 / 50); stampI(-1, n[3], (c.st.q ? 0 : logicV) / 50);
          break;
        }
        case 'counter': for (let i = 0; i < 4; i++) { stampG(n[1 + i], -1, 1 / 50); stampI(-1, n[1 + i], ((c.st.n >> i) & 1 ? logicV : 0) / 50); } break;
        case 'timer555': {
          const [gnd, , out, , ctrl, , dis, vcc] = n;
          stampG(vcc, ctrl, 1 / 5000); stampG(ctrl, gnd, 1 / 10000);          // internal 5k-5k-5k divider
          stampG(vcc, gnd, 1 / 30000);                                          // quiescent current
          if (c.st.q) { stampG(out, vcc, 1 / 10); stampI(out, vcc, 1.5 / 10); } // output high: about Vcc - 1.5 V
          else stampG(out, gnd, 1 / 10);
          stampG(dis, gnd, c.st.q ? 1e-9 : 1 / 10);                             // discharge transistor on while low
          break;
        }
        case 'sevenseg': {
          const nVt = 2 * VT, Is = 0.01 / Math.exp(2.0 / nVt);
          for (let i = 0; i < 7; i++) {
            const vd = V(n[i], xk) - V(n[7], xk);
            const I = Is * (ex(vd / nVt) - 1), G = (Is / nVt) * ex(vd / nVt) + 1e-12;
            stampNL([n[i], n[7]], [I, -I], [[G, -G], [-G, G]], [V(n[i], xk), V(n[7], xk)]);
          }
          break;
        }
        case 'relay': stampG(n[0], n[1], 1 / c.R); stampG(n[2], n[3], c.st.on ? 100 : 1e-9); break;
        default: break;
      }
    }
  }

  function solve() {
    const n = size;
    const a = A, r = b;
    const sol = new Float64Array(n);
    // Gaussian elimination with partial pivoting (in place on A/b, rebuilt every iteration anyway)
    for (let i = 0; i < n; i++) {
      let p = i, best = Math.abs(a[i][i]);
      for (let k = i + 1; k < n; k++) { const v = Math.abs(a[k][i]); if (v > best) { best = v; p = k; } }
      if (best < 1e-18) return null;
      if (p !== i) { const tmp = a[i]; a[i] = a[p]; a[p] = tmp; const tb = r[i]; r[i] = r[p]; r[p] = tb; }
      const piv = a[i][i];
      for (let k = i + 1; k < n; k++) {
        const f = a[k][i] / piv;
        if (f === 0) continue;
        const ak = a[k], ai = a[i];
        for (let j = i; j < n; j++) ak[j] -= f * ai[j];
        r[k] -= f * r[i];
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = r[i];
      for (let j = i + 1; j < n; j++) s -= a[i][j] * sol[j];
      sol[i] = s / a[i][i];
    }
    return sol;
  }

  const nonlinear = live.some((c) => ['diode', 'led', 'zener', 'npn', 'pnp', 'nmos', 'opamp', 'sevenseg'].includes(c.type));
  let failures = 0;
  function step(dt) {
    lastDt = dt;
    digital();
    let xk = x;
    let ok = false;
    for (let it = 0; it < (nonlinear ? 60 : 1); it++) {
      build(dt, xk);
      const sol = solve();
      if (!sol) { failures++; break; }
      // limit junction voltage jumps
      if (nonlinear) {
        for (const c of live) {
          if (c.type === 'diode' || c.type === 'led' || c.type === 'zener') {
            const [a1, k1] = c.n, nVt = c.nf * VT;
            const vo = V(a1, xk) - V(k1, xk), vn = (a1 < 0 ? 0 : sol[a1]) - (k1 < 0 ? 0 : sol[k1]);
            const vl = lim(vn, vo, nVt);
            if (vl !== vn && a1 >= 0) sol[a1] = (k1 < 0 ? 0 : sol[k1]) + vl;
          }
        }
      }
      let delta = 0;
      for (let i = 0; i < N; i++) delta = Math.max(delta, Math.abs(sol[i] - xk[i]));
      // damped Newton: node voltages move at most 1.5 V per iteration, so transistors converge from a cold start
      if (nonlinear && delta > 1.5) { const k = 1.5 / delta; for (let i = 0; i < N; i++) sol[i] = xk[i] + (sol[i] - xk[i]) * k; }
      xk = sol;
      if (!nonlinear || delta < 1e-6) { ok = true; break; }
    }
    if (!xk.every(Number.isFinite)) { failures++; return false; }
    x = xk;
    if (!ok && nonlinear) failures++;
    // commit state
    for (const c of live) {
      if (c.type === 'capacitor') c.st.v = V(c.n[0]) - V(c.n[1]);
      if (c.type === 'inductor') c.st.i += (dt / c.L) * (V(c.n[0]) - V(c.n[1]));
      if (c.type === 'motor') { const i = (V(c.n[0]) - V(c.n[1])) / c.R; c.st.w += (i * 40 - c.st.w) * Math.min(1, dt * 8); c.st.angle = (c.st.angle || 0) + c.st.w * dt; }
    }
    t += dt;
    return true;
  }

  /** Current into each pin of a component, from its node (A). Positive = flowing into the part. */
  function pinCurrents(c) {
    if (!c.n || c.bad) return [];
    const n = c.n, v = (i) => V(n[i]);
    switch (c.type) {
      case 'battery': case 'dc': case 'ac': case 'clock': return [x[c.k], -x[c.k]];
      case 'opamp': return [0, 0, x[c.k]];
      case 'resistor': case 'lamp': case 'buzzer': case 'motor': { const i = (v(0) - v(1)) / c.R; return [i, -i]; }
      case 'pot': { const r1 = Math.max(1, c.R * c.pos), r2 = Math.max(1, c.R * (1 - c.pos)); const i1 = (v(0) - v(1)) / r1, i2 = (v(1) - v(2)) / r2; return [i1, i2 - i1, -i2]; }
      case 'capacitor': { const i = (c.C / lastDt) * (v(0) - v(1) - (c.st.vPrev ?? c.st.v)); return [i, -i]; }
      case 'inductor': return [c.st.i, -c.st.i];
      case 'switch': case 'pushbutton': { const i = (v(0) - v(1)) * (c.closed ? 100 : 1e-9); return [i, -i]; }
      case 'diode': case 'led': case 'zener': { const [i] = diodeI(c, v(0) - v(1)); return [i, -i]; }
      case 'npn': case 'pnp': { const r = bjt(c, v(1) - v(2), v(1) - v(0)); return [r.ic, r.ib, -(r.ic + r.ib)]; }
      case 'nmos': { const r = mos(v(1) - v(2), v(0) - v(2), c); return [r.id, 0, -r.id]; }
      case 'relay': { const i = (v(0) - v(1)) / c.R, j = (v(2) - v(3)) * (c.st.on ? 100 : 1e-9); return [i, -i, j, -j]; }
      case 'sevenseg': {
        const nVt = 2 * VT, Is = 0.01 / Math.exp(2.0 / nVt);
        const seg = Array.from({ length: 7 }, (_, i) => Is * (ex((v(i) - v(7)) / nVt) - 1));
        return [...seg, -seg.reduce((a, b2) => a + b2, 0)];
      }
      case 'timer555': {
        const [gnd, , out, , ctrl, , dis, vcc] = n.map((q) => V(q));
        const ivcc = (vcc - ctrl) / 5000 + (vcc - gnd) / 30000 + (c.st.q ? (vcc - 1.5 - out) / 10 : 0);
        const iout = c.st.q ? -(vcc - 1.5 - out) / 10 : (out - gnd) / 10;
        const idis = c.st.q ? 0 : (dis - gnd) / 10;
        const ictl = (ctrl - vcc) / 5000 + (ctrl - gnd) / 10000;
        const ignd = -(ivcc + iout + idis + ictl);
        return [ignd, 0, iout, 0, ictl, 0, idis, ivcc];
      }
      default: {
        // digital outputs (gates, flip-flops, counters): Norton 50 ohm drivers
        const outs = c.type === 'dff' ? [[2, c.st.q], [3, !c.st.q]] : c.type === 'counter' ? [0, 1, 2, 3].map((i) => [1 + i, (c.st.n >> i) & 1]) : [[n.length - 1, c.out]];
        const r = n.map(() => 0);
        for (const [i, lvl] of outs) r[i] = (v(i) - (lvl ? logicV : 0)) / 50;
        return r;
      }
    }
  }
  // capacitors need the voltage before the step to report their current
  const _step = step;
  function stepped(dt) { for (const c of live) if (c.type === 'capacitor') c.st.vPrev = c.st.v; return _step(dt); }

  return {
    comps, live, nets, problems, logicV,
    step: stepped,
    get t() { return t; },
    get failures() { return failures; },
    voltage: (name) => (isGround(name) ? 0 : netIndex.has(name) ? x[netIndex.get(name)] : NaN),
    nodeV: (i) => V(i),
    pinCurrents,
    byId: (id) => comps.find((c) => c.id === id),
    reset() { x = new Float64Array(size); t = 0; for (const c of live) { if (c.type === 'capacitor') c.st.v = parseValue(c.initial, 0); if (c.type === 'inductor') c.st.i = 0; } },
  };
}

/** A sensible time step from the circuit's own time constants (each capacitor with the resistors on its nets). */
export function pickDt(def, sim) {
  if (def.dt) return parseValue(def.dt, 1e-5);
  const res = sim.live.filter((c) => c.type === 'resistor' || c.type === 'pot' || c.type === 'lamp');
  const rOn = (c) => {
    const nets = new Set(c.n.filter((q) => q >= 0));
    const rs = res.filter((r) => r.n.some((q) => nets.has(q))).map((r) => r.R);
    return rs.length ? Math.min(...rs) : null;
  };
  let tau = Infinity;
  for (const c of sim.live) {
    if (c.type === 'capacitor') { const r = rOn(c); if (r) tau = Math.min(tau, c.C * r); }
    if (c.type === 'inductor') tau = Math.min(tau, c.L / (rOn(c) || 100));
    if (c.type === 'clock' || c.type === 'ac') tau = Math.min(tau, 1 / (c.freq * 3));
  }
  if (!Number.isFinite(tau)) return 1e-3;
  return Math.min(2e-3, Math.max(1e-7, tau / 60));
}
