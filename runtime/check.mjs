// Headless check of a Workshop model: builds it with the real kit and three.js in Node,
// runs update() across the whole cycle, and validates the definition.
//   node <runtime>/check.mjs model.js
// Prints "CHECK OK" or the problems, exit code 1 on failure. Needs no browser.
import * as THREE from './vendor/three/three.module.js';
import { makeKit } from './kit.js';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const file = process.argv[2] || 'model.js';
const problems = [];
const warn = [];
let def;
try {
  def = (await import(pathToFileURL(resolve(file)).href + `?v=${Date.now()}`)).default;
} catch (e) {
  console.log(`CHECK FAILED\n- model.js does not load: ${e.stack || e}`);
  process.exit(1);
}
if (!def || typeof def !== 'object') problems.push('model.js must `export default { ... }`');
else {
  if (!def.title) problems.push('missing title');
  if (typeof def.build !== 'function') problems.push('missing build(S)');
  const ch = def.chapters || [];
  if (!ch.length) warn.push('no chapters: the stage list will be empty');
  ch.forEach((c, i) => {
    if (!c.name) problems.push(`chapter ${i} has no name`);
    if (!(c.from >= 0 && c.from <= 1 && c.to >= 0 && c.to <= 1)) problems.push(`chapter ${i} from/to must be 0..1 (got ${c.from}, ${c.to})`);
    if (!c.text) warn.push(`chapter ${i} has no text`);
  });
  (def.quiz || []).forEach((q, i) => {
    if (!Array.isArray(q.options) || !(q.answer >= 0 && q.answer < q.options.length)) problems.push(`quiz ${i}: answer must index options`);
  });
  (def.controls || []).forEach((c, i) => { if (!c.key || !c.label) problems.push(`control ${i} needs key and label`); });
}
if (!problems.length) {
  try {
    const root = new THREE.Group();
    const S = makeKit(THREE, root);
    S.scene = new THREE.Scene(); S.scene.add(root);
    S.camera = new THREE.PerspectiveCamera();
    S.renderer = null;
    const model = def.build(S);
    if (!model || typeof model.update !== 'function') problems.push('build(S) must return { update(t, s) }');
    else {
      const controls = {};
      (def.controls || []).forEach((c) => (controls[c.key] = c.value ?? c.min ?? 0));
      let prev = 0, cur = 0;
      const s = { time: 0, dt: 1 / 60, dtCycle: 1 / 240, controls, playing: true, speed: 1,
        crossed(p) { const d = ((cur - prev) % 1 + 1) % 1; return d > 0 && d < 0.5 && ((((p - prev) % 1) + 1) % 1) > 0 && ((((p - prev) % 1) + 1) % 1) <= d; } };
      for (let i = 0; i <= 240; i++) {
        const t = (i / 240) % 1;
        prev = cur; cur = t;
        s.time = i / 240;
        model.update(t, s);
        for (const r of model.readouts || []) r.value(t, s);
        if (model.rate) model.rate(s);
      }
      root.updateMatrixWorld(true);
      let bad = 0;
      root.traverse((o) => { const p = o.position; if (!Number.isFinite(p.x + p.y + p.z) || !Number.isFinite(o.rotation.x + o.rotation.y + o.rotation.z) || !Number.isFinite(o.scale.x + o.scale.y + o.scale.z)) bad++; });
      if (bad) problems.push(`${bad} object(s) got NaN/Infinity position, rotation or scale during update()`);
      const named = S._parts.length;
      if (!/S\.sound\.(play|loop|engine)/.test(def.build.toString())) warn.push('no sounds: use S.sound.play/loop/engine for the sounds the real thing makes');
      if (named < 4) warn.push(`only ${named} named parts: name the parts people should be able to click`);
      const noInfo = S._parts.filter((p) => !p.info).map((p) => p.name);
      if (noInfo.length) warn.push(`parts without info: ${noInfo.slice(0, 8).join(', ')}`);
      const box = new THREE.Box3().setFromObject(root);
      if (box.isEmpty()) problems.push('the model is empty (nothing was added to the scene)');
      else {
        const sz = box.getSize(new THREE.Vector3());
        console.log(`size ${sz.x.toFixed(2)} x ${sz.y.toFixed(2)} x ${sz.z.toFixed(2)}, ${named} named parts, ${(def.chapters || []).length} chapters`);
      }
    }
  } catch (e) {
    problems.push(`error while building or animating: ${e.stack || e}`);
  }
}
warn.forEach((w) => console.log(`warning: ${w}`));
if (problems.length) { console.log('CHECK FAILED\n' + problems.map((p) => `- ${p}`).join('\n')); process.exit(1); }
console.log('CHECK OK');
