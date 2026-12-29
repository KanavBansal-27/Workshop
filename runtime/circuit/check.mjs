// Headless check of a Workshop circuit: validates circuit.json and runs the simulation for a while in Node.
//   node <runtime>/circuit/check.mjs circuit.json      -> CHECK OK / CHECK FAILED (exit 1)
import { readFileSync } from 'node:fs';
import { makeSim, pickDt, parseValue, normType, PIN_NAMES } from './sim.js';
import { planBoard, verifyBoard } from './breadboard.js';

const file = process.argv[2] || 'circuit.json';
const problems = [], warn = [];
let def;
try { def = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.log(`CHECK FAILED\n- circuit.json is not valid JSON: ${e.message}`); process.exit(1); }
if (!def.title) problems.push('missing title');
const comps = def.components || [];
if (comps.length < 2) problems.push('needs at least two components');
const ids = new Set();
const spots = new Map();
for (const c of comps) {
  if (!c.id) problems.push(`a ${c.type} has no id`);
  else if (ids.has(c.id)) problems.push(`duplicate id ${c.id}`);
  ids.add(c.id);
  const t = normType(c.type);
  if (!PIN_NAMES[t]) continue;
  if (!Array.isArray(c.at) || c.at.length !== 2 || !c.at.every(Number.isFinite)) problems.push(`${c.id}: "at" must be [x, y] grid numbers`);
  else {
    const k = c.at.join(',');
    if (spots.has(k) && t !== 'ground') problems.push(`${c.id} and ${spots.get(k)} are drawn on the same spot [${k}]: move one`);
    spots.set(k, c.id);
  }
  if (c.rot != null && ![0, 90, 180, 270].includes(c.rot)) problems.push(`${c.id}: rot must be 0, 90, 180 or 270`);
  if (['resistor', 'capacitor', 'inductor'].includes(t) && !(parseValue(c.value, 0) > 0)) problems.push(`${c.id}: value "${c.value}" is not a positive number like "470", "4.7k", "10u"`);
}
for (const ch of def.chapters || []) for (const f of ch.focus || []) if (!ids.has(f)) problems.push(`chapter "${ch.name}" focuses on unknown id ${f}`);
for (const p of def.probes || []) if (!p.node) problems.push('a probe needs a node (net name)');
(def.quiz || []).forEach((q, i) => { if (!Array.isArray(q.options) || !(q.answer >= 0 && q.answer < q.options.length)) problems.push(`quiz ${i}: answer must index options`); });
if (!(def.chapters || []).length) warn.push('no chapters: add 3 to 5 stages that explain it');

if (!problems.length) {
  try {
    const sim = makeSim(def);
    problems.push(...sim.problems);
    if (!sim.problems.length) {
      for (const p of def.probes || []) if (Number.isNaN(sim.voltage(p.node))) problems.push(`probe node "${p.node}" is not a net in the circuit`);
      const dt = pickDt(def, sim);
      const T = Math.min(parseValue(def.timescale, 1) * 4, 20000 * dt);
      const n = Math.ceil(T / dt);
      let bad = 0;
      for (let i = 0; i < n; i++) if (!sim.step(dt)) bad++;
      if (bad > n * 0.02) problems.push(`the simulation failed on ${bad} of ${n} steps: check for parts shorting a supply or nets connected to nothing`);
      // each net should touch at least two pins
      const count = new Map();
      for (const c of sim.live) c.pins.forEach((p) => count.set(p, (count.get(p) || 0) + 1));
      for (const [net, k] of count) if (k < 2 && !/^(gnd|0)$/i.test(net)) warn.push(`net "${net}" connects to only one pin (an open wire)`);
      for (const c of sim.live) {
        const I = sim.pinCurrents(c);
        if (c.type === 'led' && Math.abs(I[0]) > 0.05) warn.push(`${c.id}: ${(I[0] * 1000).toFixed(0)} mA would burn a real LED: add or raise its resistor`);
        if ((c.type === 'battery' || c.type === 'dc') && Math.abs(I[0]) > 5) problems.push(`${c.id} is shorted (${Math.abs(I[0]).toFixed(1)} A)`);
      }
      // the breadboard view must be able to build it, and build it right
      const plan = planBoard(sim.comps, sim.logicV);
      if (!plan) warn.push('too big for the breadboard view');
      else {
        const wrong = verifyBoard(sim.comps, plan);
        if (wrong.length) warn.push(`breadboard: ${wrong.slice(0, 4).join('; ')}`);
        else console.log(`breadboard: ${plan.cols} columns, ${plan.wires.length} wires, matches the schematic`);
      }
      console.log(`simulated ${T.toFixed(4)} s in ${n} steps of ${dt.toExponential(2)} s, ${sim.live.length} parts, ${sim.nets.length} nets`);
    }
  } catch (e) { problems.push(`simulation error: ${e.stack || e}`); }
}
warn.forEach((w) => console.log(`warning: ${w}`));
if (problems.length) { console.log('CHECK FAILED\n' + problems.map((p) => `- ${p}`).join('\n')); process.exit(1); }
console.log('CHECK OK');
