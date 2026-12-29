// Workshop page runtime: turns a model definition (model.js, see API.md) into an interactive 3D explainer.
// Orbit, play/pause, speed, stages, timeline scrub, click-a-part info, steady labels, exploded view with
// one-part isolation, vertical + horizontal section cuts with a stop at 50%, X-ray, sound driven by the
// model, a narrated tour, quiz, light/dark themes. Talks to the Workshop app via postMessage.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeKit } from './kit.js';
import { makeSound, showCredits } from './sound.js';
import { makeVoice } from './voice.js';
import { realGlass } from './glass.js';
import { post, showError, installErrorHandlers, h, esc, mod, initialTheme, applyTheme, detentSlider } from './common.js';

/** Entry point used by every model page: imports model.js and runs it. */
export async function boot(url = './model.js') {
  installErrorHandlers();
  let def;
  try {
    def = (await import(new URL(url, location.href).href)).default;
  } catch (e) {
    showError(`Could not load model.js: ${e.message || e}`);
    return;
  }
  try {
    run(def);
  } catch (e) {
    showError(String(e.stack || e));
  }
}

const ICON = {
  back: '<svg viewBox="0 0 16 16"><path d="M10 3 5 8l5 5"/></svg>',
  prev: '<svg viewBox="0 0 16 16"><path d="M4 3v10M13 3 6 8l7 5z"/></svg>',
  next: '<svg viewBox="0 0 16 16"><path d="M12 3v10M3 3l7 5-7 5z"/></svg>',
  play: '<svg viewBox="0 0 16 16"><path d="M5 3l8 5-8 5z"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><path d="M5 3v10M11 3v10"/></svg>',
};

export function run(def) {
  installErrorHandlers();
  const HUE = (i) => ['#3b82f6', '#f59e0b', '#ef4444', '#64748b', '#22c55e', '#a855f7'][i % 6];
  const chapters = (def.chapters || []).map((c, i) => ({ ...c, color: typeof c.color === 'string' ? c.color : HUE(c.color ?? i) }));
  const cyclic = def.cyclic !== false;
  const duration = def.duration || 6;
  document.title = (def.title || 'Workshop').replace(/<[^>]+>/g, '');
  let theme = initialTheme();
  applyTheme(theme);

  // ---------- DOM ----------
  document.body.classList.add('ws');
  realGlass('.ws-bar, .ws-block, .ws-info, .ws-chip, .ws-back, .ws-toast, .ws-quiz-card, .ws-left, #ws-error');
  const app = h('div', 'ws-app');
  app.innerHTML = `
    <div class="ws-stage"><canvas></canvas><svg class="ws-leaders"></svg><div class="ws-labels"></div></div>
    <header class="ws-head">
      <div class="ws-kicker">${esc(def.kicker || 'Workshop · interactive model')}</div>
      <h1>${def.title || 'Untitled model'}</h1>
      ${def.subtitle ? `<p class="ws-sub">${def.subtitle}</p>` : ''}
    </header>
    <aside class="ws-left">
      <div class="ws-chapter-now">
        <div class="ws-chapter-num"></div>
        <div class="ws-chapter-name"></div>
        <p class="ws-chapter-text"></p>
      </div>
      <div class="ws-chapters"></div>
    </aside>
    <aside class="ws-right">
      <div class="ws-info" hidden>
        <div class="ws-sec"><span>Part</span><span class="ws-info-nav"><button data-p="-1" title="Previous part">‹</button><button data-p="1" title="Next part">›</button><button class="ws-x" title="Close">×</button></span></div>
        <div class="ws-info-name"></div>
        <p class="ws-info-text"></p>
        <div class="ws-info-btns">
          <button class="ws-btn ws-say" title="Hear it explained">Explain aloud</button>
          <button class="ws-btn ws-iso" title="Show only this part">Show only this</button>
          <button class="ws-btn ws-ask" title="Ask Workshop about it">Ask</button>
        </div>
      </div>
      <div class="ws-block ws-readouts-wrap"><div class="ws-sec">Live readouts</div><dl class="ws-readouts"></dl></div>
      <div class="ws-block ws-controls-wrap"><div class="ws-sec">Controls</div><div class="ws-controls"></div></div>
      <div class="ws-block ws-apart"><div class="ws-sec">Take it apart</div><div class="ws-apart-body"></div></div>
      <div class="ws-block ws-facts-wrap"><div class="ws-sec">Facts</div><dl class="ws-facts"></dl></div>
    </aside>
    <footer class="ws-bar">
      <div class="ws-transport">
        <button class="ws-round" data-k="prev" title="Previous stage (←)">${ICON.prev}</button>
        <button class="ws-round ws-play" data-k="play" title="Play / pause (Space)">${ICON.pause}</button>
        <button class="ws-round" data-k="next" title="Next stage (→)">${ICON.next}</button>
      </div>
      <div class="ws-timeline"><div class="ws-bands"></div><div class="ws-head-mark"></div></div>
      <div class="ws-seg ws-speeds"></div>
      <div class="ws-tools">
        <button class="ws-pill on" data-t="labels" title="Labels (L)">Labels</button>
        <button class="ws-pill" data-t="xray" title="See through (X)">X-ray</button>
        <button class="ws-pill" data-t="sound" title="Sound from the machine (S)">Sound</button>
        <button class="ws-pill" data-t="narrate" title="Narrated tour (N)">Voice</button>
        <button class="ws-pill ws-details" data-k="details" title="Readouts, controls, take apart">Details</button>
        ${def.quiz?.length ? '<button class="ws-btn" data-k="quiz">Quiz</button>' : ''}
        <button class="ws-btn" data-k="reset" title="Reset view (R)">Reset</button>
      </div>
    </footer>
    <button class="ws-back" hidden>${ICON.back}<span>Show all parts</span></button>
    <div class="ws-toast" hidden></div>
    <div class="ws-quiz" hidden></div>`;
  document.body.appendChild(app);
  const $ = (s) => app.querySelector(s);
  const placePanels = () => { $('.ws-left').style.top = `${Math.round($('.ws-head').getBoundingClientRect().bottom + 18)}px`; };
  placePanels();
  addEventListener('resize', placePanels);
  document.fonts?.ready.then(placePanels);
  const canvas = $('canvas');
  const stage = $('.ws-stage');
  let toastT = 0;
  function toast(text) { const t = $('.ws-toast'); t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3200); }

  // ---------- three ----------
  // low-power: laptops with two GPUs draw this on the built-in one and leave the big one asleep
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose?.(); pmrem.dispose();
  scene.environmentIntensity = 0.55;
  // loop state lives up here because the camera controls call wake() while the page is still being set up
  const STEP = 1000 / 60;
  let last = performance.now(), due = 0, awakeTill = 0, looping = true;
  const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 500);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.addEventListener('start', () => { st.userMoved = true; st.dragging = true; });
  controls.addEventListener('end', () => (st.dragging = false));
  controls.addEventListener('change', () => { st.camMoved = performance.now(); wake(); });

  const hemi = new THREE.HemisphereLight(0xffffff, 0x8892a0, 1.1); scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 1.9); key.position.set(5, 9, 7); scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfdcff, 0.7); rim.position.set(-6, 3, -6); scene.add(rim);

  const root = new THREE.Group();
  scene.add(root);
  const S = makeKit(THREE, root);
  S.scene = scene; S.camera = camera; S.renderer = renderer;
  const snd = makeSound();
  S.sound = snd.api;
  const voice = makeVoice(post, (t) => toast(t));
  const hasSound = /S\.sound\.(play|loop|engine)/.test(String(def.build));

  const model = def.build(S) || {};
  if (typeof model.update !== 'function') throw new Error('build(S) must return an object with update(t, s)');

  // ---------- state ----------
  const st = {
    t: def.start ?? 0, prevT: def.start ?? 0, time: 0, dt: 0, dtCycle: 0, playing: true, speed: 1,   // every model starts at 1x
    controls: {}, explode: 0, cutV: 0, cutH: 0, xray: false, labels: true, narrate: false, sound: false,
    selected: null, isolate: false, scrubbing: false, tween: null, details: false, holding: false,
  };
  (def.controls || []).forEach((c) => (st.controls[c.key] = c.value ?? c.min ?? 0));
  const sPublic = {
    get time() { return st.time; }, get dt() { return st.dt; }, get dtCycle() { return st.dtCycle; },
    controls: st.controls, get playing() { return st.playing; }, get speed() { return st.speed; },
    /** True on the frame the cycle passes position p (0..1) going forward. Use it to fire sounds. */
    crossed(p) {
      const d = mod(st.t - st.prevT, 1);
      if (d <= 0 || d > 0.5) return false;
      const k = mod(p - st.prevT, 1);
      return k > 0 && k <= d;
    },
  };

  model.update(st.t, sPublic);
  root.updateMatrixWorld(true);

  // ---------- framing ----------
  const bbox = new THREE.Box3().setFromObject(root);
  const size = bbox.getSize(new THREE.Vector3());
  const centre = bbox.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 0.01);
  const camTarget = new THREE.Vector3(...(def.camera?.target || centre.toArray()));
  const camDir = (def.camera?.position ? new THREE.Vector3(...def.camera.position).sub(camTarget) : new THREE.Vector3(1, 0.65, 1.35)).normalize();
  const fitR = Math.max(radius * 0.82, Math.max(bbox.min.distanceTo(camTarget), bbox.max.distanceTo(camTarget)) * 0.7);
  let free = { l: 0, r: innerWidth, t: 0, b: innerHeight };
  // what the view frames: the whole model, or (while exploded) the spread-out parts
  const fit = { target: camTarget.clone(), r: fitR };
  function fitDistance() {
    const W = stage.clientWidth || innerWidth, H = stage.clientHeight || innerHeight;
    const fw = Math.max(200, free.r - free.l - (st.labels && !st.isolate ? 190 : 40)), fh = Math.max(200, free.b - free.t);
    const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const halfV = Math.atan(tv * (fh / H)), halfH = Math.atan(tv * (W / H) * (fw / W));
    return (fit.r / Math.sin(Math.min(halfV, halfH))) * (def.camera?.zoom ? 1 / def.camera.zoom : 1);
  }
  let camGoal = null, camBack = null;
  function resetView(smooth = false) {
    const pos = fit.target.clone().addScaledVector(camDir, fitDistance());
    if (smooth) { camGoal = { pos, target: fit.target.clone() }; return; }
    camGoal = null; camera.position.copy(pos); controls.target.copy(fit.target); controls.update();
  }
  function refit() {
    if (st.isolate && st.selected) {
      // one part alone: frame just that part
      const b = new THREE.Box3().setFromObject(st.selected.obj);
      if (!b.isEmpty()) {
        fit.target.copy(b.getCenter(new THREE.Vector3()));
        fit.r = Math.max(radius * 0.03, b.getSize(new THREE.Vector3()).length() * 0.56);
        return;
      }
    }
    if (st.explode <= 0.001) { fit.target.copy(camTarget); fit.r = fitR; return; }
    const b = new THREE.Box3();
    parts.forEach((p) => b.expandByObject(p.obj));
    if (b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3());
    fit.target.copy(camTarget).lerp(c, Math.min(1, st.explode * 1.5));
    fit.r = Math.max(fitR, Math.max(b.min.distanceTo(fit.target), b.max.distanceTo(fit.target)) * 0.72);
  }
  resetView();
  controls.minDistance = radius * 0.05;
  controls.maxDistance = radius * 12;
  camera.near = radius / 200; camera.far = radius * 60; camera.updateProjectionMatrix();

  // ---------- theme ----------
  function setTheme(t) {
    theme = t;
    applyTheme(t);
    const light = t === 'light';
    S._edgeMat.color.set(light ? 0x1f2430 : 0x05080d);
    S._edgeMat.opacity = light ? 0.62 : 0.5;
    hemi.color.set(light ? 0xffffff : 0xdbeafe); hemi.groundColor.set(light ? 0x9aa3ad : 0x1e293b);
    hemi.intensity = light ? 1.15 : 1.3;
    scene.environmentIntensity = light ? 0.6 : 0.45;
  }
  setTheme(theme);

  // ---------- parts ----------
  const parts = S._parts;
  const partOf = new Map();
  parts.forEach((p, i) => { p.n = i + 1; p.obj.traverse((o) => { if (!partOf.has(o)) partOf.set(o, p); }); });
  const tmpV = new THREE.Vector3(), tmpW = new THREE.Vector3();
  parts.forEach((p) => {
    const b = new THREE.Box3().setFromObject(p.obj);
    const c = b.isEmpty() ? p.obj.getWorldPosition(new THREE.Vector3()) : b.getCenter(new THREE.Vector3());
    p.anchor = p.obj.worldToLocal(c.clone());
    // exploded view: parts without their own direction move straight out from the middle
    let a = p.obj.parent, nested = false;
    while (a && a !== root) { if (parts.some((q) => q.obj === a)) { nested = true; break; } a = a.parent; }
    p.auto = null;
    if (!p.explode.lengthSq() && !nested) {
      const d = c.clone().sub(centre);
      if (d.lengthSq() < (radius * 0.05) ** 2) d.set(0, 1, 0);
      p.auto = d.normalize();
    }
  });
  const meshes = [];
  root.traverse((o) => { if (o.isMesh || o.isLineSegments || o.isPoints) meshes.push(o); });

  // ---------- materials: x-ray, highlight, two-sided while cut ----------
  const allMats = new Set();
  root.traverse((o) => { if (o.isMesh && !o.userData.isEdge) [].concat(o.material).forEach((m) => allMats.add(m)); });
  allMats.forEach((m) => { m.userData.baseOpacity ??= m.opacity; m.userData.baseTransparent = m.transparent; m.userData.baseDepthWrite = m.depthWrite; m.userData.baseSide = m.side; });
  const swapped = [];
  function applyMats() {
    const cut = st.cutV > 0.001 || st.cutH > 0.001;
    allMats.forEach((m) => {
      if (st.xray) { m.transparent = true; m.opacity = Math.min(m.userData.baseOpacity, 0.16); m.depthWrite = false; }
      else { m.transparent = m.userData.baseTransparent; m.opacity = m.userData.baseOpacity; m.depthWrite = m.userData.baseDepthWrite; }
      m.side = cut ? THREE.DoubleSide : m.userData.baseSide;
      m.needsUpdate = true;
    });
    swapped.forEach(([, orig, hm]) => { hm.side = cut ? THREE.DoubleSide : orig.userData.baseSide ?? THREE.FrontSide; hm.needsUpdate = true; });
  }
  function highlight(p) {
    swapped.splice(0).forEach(([mesh, m]) => (mesh.material = m));
    if (!p) return;
    p.obj.traverse((o) => {
      if (!o.isMesh || o.userData.isEdge || partOf.get(o) !== p || Array.isArray(o.material)) return;
      const m = o.material.clone();
      m.userData = { ...o.material.userData };
      // shown alone, the part keeps its real colours
      if (!st.isolate && m.emissive) { m.emissive = new THREE.Color(theme === 'light' ? 0x0e7490 : 0x0891b2); m.emissiveIntensity = 0.55; }
      m.opacity = Math.max(m.opacity, 0.9); m.transparent = m.opacity < 1; m.depthWrite = true;
      swapped.push([o, o.material, m]);
      o.material = m;
    });
  }
  // "show only this": the camera flies to the part while everything else fades and drifts away. Each hidden object
  // ends up on a layer the camera does not draw (layers are per object, children unaffected), so it costs nothing.
  const inside = (o, top) => { for (let x = o; x; x = x.parent) if (x === top) return true; return false; };
  const fading = new Set();
  const awayFrom = new THREE.Vector3();
  const FADE = 0.6;   // seconds
  const ease = (k) => k * k * (3 - 2 * k);
  function applyIsolate() {
    const only = st.isolate && st.selected ? st.selected.obj : null;
    meshes.forEach((o) => {
      const u = o.userData, goal = only && !inside(o, only) ? 1 : 0;
      if ((u.fadeGoal || 0) === goal) return;
      u.fade ??= 0; u.fadeGoal = goal;
      fading.add(o);
    });
    if (only) new THREE.Box3().setFromObject(only).getCenter(awayFrom);
    $('.ws-iso').textContent = st.isolate ? 'Show all parts' : 'Show only this';
    $('.ws-iso').classList.toggle('on', st.isolate);
    $('.ws-back').hidden = !st.isolate;
    st.relabel = true;
    wake();
  }
  function endFade(o) {
    const u = o.userData;
    if (u.fadeMat) { if (o.material === u.fadeMat) o.material = u.fadeOrig; u.fadeMat.dispose(); u.fadeMat = u.fadeOrig = null; }
    o.layers.set(u.fade >= 1 ? 1 : 0);
    fading.delete(o);
  }
  function runFades(dt) {
    fading.forEach((o) => {
      const u = o.userData;
      u.fade = u.fadeGoal ? Math.min(1, u.fade + dt / FADE) : Math.max(0, u.fade - dt / FADE);
      if (u.fade === u.fadeGoal || Array.isArray(o.material)) { u.fade = u.fadeGoal; endFade(o); return; }
      o.layers.set(0);
      if (!u.fadeMat || o.material !== u.fadeMat) {
        u.fadeMat?.dispose();
        u.fadeOrig = o.material; u.fadeMat = o.material.clone();
        u.fadeMat.transparent = true; u.fadeMat.depthWrite = false;
        o.material = u.fadeMat;
      }
      if (u.fadeOrig.color) u.fadeMat.color.copy(u.fadeOrig.color);
      u.fadeMat.opacity = u.fadeOrig.opacity * (1 - ease(u.fade));
    });
    // the drift: parts slide away from the chosen one as they fade, and back as they return
    parts.forEach((p) => {
      const go = st.isolate && st.selected && !inside(p.obj, st.selected.obj) && !inside(st.selected.obj, p.obj);
      p.away = go ? Math.min(1, (p.away || 0) + dt / FADE) : Math.max(0, (p.away || 0) - dt / FADE);
    });
  }
  /** Fly to one part and show it alone; focus(null) brings everything back. */
  function focus(p) {
    if (p && !st.isolate) camBack = { pos: camera.position.clone(), target: controls.target.clone(), moved: st.userMoved };
    if (p !== st.selected) select(p, { keep: true });
    st.isolate = !!p;
    highlight(st.selected);
    applyMats();
    applyIsolate();
    refit();
    if (p) {
      const dir = camera.position.clone().sub(controls.target).normalize();
      camGoal = { pos: fit.target.clone().addScaledVector(dir, fitDistance()), target: fit.target.clone() };
      st.userMoved = true;
    } else if (camBack) { camGoal = { pos: camBack.pos, target: camBack.target }; st.userMoved = camBack.moved; camBack = null; }
  }

  // ---------- section cuts ----------
  const planeV = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  const planeH = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  const corners = [];
  for (const x of [bbox.min.x, bbox.max.x]) for (const y of [bbox.min.y, bbox.max.y]) for (const z of [bbox.min.z, bbox.max.z]) corners.push(new THREE.Vector3(x, y, z));
  const span = (n) => { const d = corners.map((c) => c.dot(n)); return [Math.min(...d), Math.max(...d)]; };
  function cutPlane(plane, k, n) {
    // keeps points with n·p < c: the part of the model on the +n side is cut away, sweeping in from the +n end
    plane.normal.copy(n).multiplyScalar(-1);
    const [lo, hi] = span(n);
    const e = radius * 0.01;
    plane.constant = THREE.MathUtils.lerp(hi + e, lo - e, k);
  }
  function facingAxis() {
    // the vertical cut removes the half nearest the camera, along the world axis closest to the view
    const d = camera.position.clone().sub(controls.target); d.y = 0;
    if (d.lengthSq() < 1e-9) d.set(0, 0, 1);
    return Math.abs(d.x) > Math.abs(d.z) ? new THREE.Vector3(Math.sign(d.x), 0, 0) : new THREE.Vector3(0, 0, Math.sign(d.z));
  }
  let vAxis = facingAxis();
  function applyCuts() {
    const planes = [];
    if (st.cutV > 0.001) { cutPlane(planeV, st.cutV, vAxis); planes.push(planeV); }
    if (st.cutH > 0.001) { cutPlane(planeH, st.cutH, new THREE.Vector3(0, 1, 0)); planes.push(planeH); }
    renderer.clippingPlanes = planes;
    st.relabel = true;
    applyMats();
  }
  const clipped = (pt) => renderer.clippingPlanes.some((pl) => pl.distanceToPoint(pt) < 0);

  // ---------- labels ----------
  // Every line ends on a spot of its part that can really be seen: a tiny picture of the scene is drawn where each
  // part has its own flat colour, and read back. The spot is stored on the part, so the line follows it as it moves.
  const labelsEl = $('.ws-labels');
  const leaders = $('.ws-leaders');
  const shown = parts.filter((p) => p.label).slice(0, def.maxLabels ?? 16);
  shown.forEach((p) => {
    p.el = h('div', 'ws-label off', `<i>${p.n}</i><span>${esc(p.name)}</span>`);
    p.el.title = 'Show only this part';
    p.el.onclick = () => focus(st.isolate && st.selected === p ? null : p);
    labelsEl.appendChild(p.el);
    p.lead = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    p.lead.innerHTML = '<path class="halo"/><path/><circle r="3"/>';
    [p.halo, p.line, p.dot] = p.lead.children;
    leaders.append(p.lead);
  });
  const isVisible = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };

  const flat = (n) => new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(n / 255, 0, 0, THREE.LinearSRGBColorSpace), side: THREE.DoubleSide, toneMapped: false });
  const idMats = [flat(0), ...parts.map((p) => flat(p.n))];
  const IDW = 224;
  let idRT = null, idBuf = null;
  const ray = new THREE.Raycaster();
  /** Draws part numbers instead of colours, using only the meshes `see` accepts. Fills idBuf, bottom row first; returns its height. */
  function idPass(see) {
    const ih = Math.max(40, Math.round((IDW * stage.clientHeight) / stage.clientWidth));
    if (!idRT || idRT.height !== ih) { idRT?.dispose(); idRT = new THREE.WebGLRenderTarget(IDW, ih); idBuf = new Uint8Array(IDW * ih * 4); }
    const undo = [];
    meshes.forEach((o) => {
      if (o.isMesh && see(o)) { undo.push([o, o.material]); o.material = idMats[partOf.get(o)?.n ?? 0]; }
      else if (o.layers.mask === 1) { undo.push([o, null]); o.layers.set(1); }
    });
    renderer.setRenderTarget(idRT);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(idRT, 0, 0, IDW, ih, idBuf);
    renderer.setRenderTarget(null);
    undo.forEach(([o, m]) => { if (m) o.material = m; else o.layers.set(0); });
    return ih;
  }
  const solid = (o) => { const m = [].concat(o.material)[0]; return (st.xray ? m.userData.baseOpacity ?? 1 : m.opacity) >= 0.5; };
  const extent = { l: null, r: null, gl: null, gr: null };
  function findAnchors() {
    const W = stage.clientWidth, H = stage.clientHeight;
    const found = new Map();
    let l = Infinity, r = -Infinity;
    // solid parts first; see-through covers only count where nothing solid of theirs shows
    for (const see of [solid, (o) => !solid(o)]) {
      const ih = idPass(see), sum = new Map();
      for (let y = 0, k = 0; y < ih; y++) for (let x = 0; x < IDW; x++, k += 4) {
        const n = idBuf[k];
        if (!n && !idBuf[k + 3]) continue;
        if (x < l) l = x;
        if (x > r) r = x;
        if (!n || found.has(n)) continue;
        const a = sum.get(n) || [0, 0, 0];
        a[0] += x; a[1] += y; a[2]++;
        sum.set(n, a);
      }
      sum.forEach(([sx, sy, c], n) => {
        const p = parts[n - 1];
        if (!p.el) return;
        // the spot chosen before can still be seen: leave the line alone
        if (p.spot && p.sx != null) {
          const ox = Math.floor((p.sx / W) * IDW), oy = Math.floor((1 - p.sy / H) * ih);
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const X = ox + dx, Y = oy + dy;
            if (X >= 0 && Y >= 0 && X < IDW && Y < ih && idBuf[(Y * IDW + X) * 4] === n) { found.set(n, null); return; }
          }
        }
        // otherwise the visible pixel nearest the middle of what can be seen
        const mx = sx / c, my = sy / c;
        let best = Infinity, bx = 0, by = 0;
        for (let y = 0, k = 0; y < ih; y++) for (let x = 0; x < IDW; x++, k += 4) {
          if (idBuf[k] !== n) continue;
          const d = (x - mx) ** 2 + (y - my) ** 2;
          if (d < best) { best = d; bx = x; by = y; }
        }
        found.set(n, [((bx + 0.5) / IDW) * 2 - 1, ((by + 0.5) / ih) * 2 - 1]);
      });
    }
    if (r > l) { extent.gl = (l / IDW) * W; extent.gr = ((r + 1) / IDW) * W; }
    shown.forEach((p) => {
      const old = p.sx == null ? null : [p.sx, p.sy];
      if (!found.has(p.n)) { p.hid = true; p.spot = null; }
      else {
        p.hid = false;
        const at = found.get(p.n);
        if (!at) return;
        ray.setFromCamera(new THREE.Vector2(...at), camera);
        const hit = ray.intersectObject(p.obj, true).find((x) => x.object.isMesh && partOf.get(x.object) === p && !clipped(x.point));
        p.spot = hit ? { o: hit.object, v: hit.object.worldToLocal(hit.point.clone()) } : null;
      }
      if (old && p.on) { place(p, W, H); p.glide = [old[0] - p.sx, old[1] - p.sy]; }
    });
  }
  /** Screen position of the end of a part's line; false when it is off the screen. */
  function place(p, W, H) {
    if (p.spot) p.spot.o.localToWorld(tmpW.copy(p.spot.v)); else p.obj.localToWorld(tmpW.copy(p.anchor));
    tmpV.copy(tmpW).project(camera);
    p.sx = (tmpV.x * 0.5 + 0.5) * W; p.sy = (-tmpV.y * 0.5 + 0.5) * H;
    return tmpV.z < 1 && Math.abs(tmpV.x) < 1.05 && Math.abs(tmpV.y) < 1.05;
  }
  function showLabel(p, on) {
    if (!!p.on === on) return;
    p.on = on;
    p.el.classList.toggle('off', !on); p.lead.classList.toggle('off', !on);
    if (!on) { p.side = null; p.dy = null; p.glide = null; }
  }
  /** Moves values at least `gap` apart, each as little as possible, inside [top, bottom]. `ys` must be sorted. */
  function spread(ys, gap, top, bottom) {
    const c = [], out = [], mean = (k) => k.sum / k.n;
    ys.forEach((y, i) => {
      c.push({ sum: y - i * gap, n: 1 });
      while (c.length > 1 && mean(c[c.length - 2]) > mean(c[c.length - 1])) { const b = c.pop(), a = c[c.length - 1]; a.sum += b.sum; a.n += b.n; }
    });
    const hi = Math.max(top, bottom - (ys.length - 1) * gap);
    c.forEach((k) => { for (let j = 0; j < k.n; j++) out.push(Math.min(hi, Math.max(top, mean(k))) + out.length * gap); });
    return out;
  }
  const turn = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const cross = (a, b, c, d) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
  let moving = false;   // are labels still sliding into place?
  function layoutLabels(W, H, freeL, freeR, freeT, freeB, dt) {
    const show = st.labels ? '' : 'none';
    if (labelsEl.style.display !== show) labelsEl.style.display = leaders.style.display = show;
    moving = false;
    if (!st.labels) return;
    const items = [], k = 1 - Math.exp(-dt * 12);
    // the two columns hug the machine, but never leave the free area
    if (extent.gl != null) {
      if (extent.l == null) { extent.l = extent.gl; extent.r = extent.gr; }
      extent.l += (extent.gl - extent.l) * k; extent.r += (extent.gr - extent.r) * k;
      if (Math.abs(extent.gl - extent.l) + Math.abs(extent.gr - extent.r) > 0.5) moving = true;
    }
    const cx = Math.min(freeR - 60, Math.max(freeL + 60, extent.l != null ? (extent.l + extent.r) / 2 : (freeL + freeR) / 2));
    shown.forEach((p) => {
      const off = st.isolate && st.selected && (p.hid || !inside(p.obj, st.selected.obj));
      const ok = !off && isVisible(p.obj) && place(p, W, H) && !(p.hid && clipped(tmpW));
      showLabel(p, ok);
      if (!ok) return;
      if (p.glide) {
        p.glide[0] *= 1 - k; p.glide[1] *= 1 - k;
        p.sx += p.glide[0]; p.sy += p.glide[1];
        if (Math.abs(p.glide[0]) + Math.abs(p.glide[1]) < 0.5) p.glide = null; else moving = true;
      }
      p.w ??= p.el.offsetWidth;
      // keep a label on its side until its part has clearly crossed the middle (no flicker while orbiting)
      const m = Math.min(70, (freeR - freeL) * 0.08);
      if (p.side == null) p.side = p.sx < cx ? -1 : 1;
      else if (p.side < 0 && p.sx > cx + m) p.side = 1;
      else if (p.side > 0 && p.sx < cx - m) p.side = -1;
      items.push(p);
    });
    const gap = 26, top = freeT + 14, bottom = freeB - 14, fits = Math.max(1, Math.floor((bottom - top) / gap) + 1);
    // one side too full: the parts nearest the middle go to the other side
    for (const side of [-1, 1]) {
      const col = items.filter((p) => p.side === side), spare = fits - (items.length - col.length);
      if (col.length > fits && spare > 0) col.sort((a, b) => Math.abs(a.sx - cx) - Math.abs(b.sx - cx)).slice(0, Math.min(col.length - fits, spare)).forEach((p) => (p.side = -side));
    }
    for (const side of [-1, 1]) {
      const col = items.filter((p) => p.side === side).sort((a, b) => a.sy - b.sy);
      if (!col.length) continue;
      const widest = Math.max(...col.map((p) => p.w));
      const lx = side < 0 ? Math.max(freeL + 10 + widest, Math.min(cx - 40, (extent.l ?? 0) - 26)) : Math.min(freeR - 10 - widest, Math.max(cx + 40, (extent.r ?? W) + 26));
      const ys = spread(col.map((p) => p.sy), gap, top, bottom), kx = lx - side * 14;
      // untangle: two lines that would cross swap their labels
      for (let n = 0, again = true; again && n < col.length; n++) {
        again = false;
        for (let i = 0; i + 1 < col.length; i++) {
          const a = col[i], b = col[i + 1];
          if (cross([kx, ys[i]], [a.sx, a.sy], [kx, ys[i + 1]], [b.sx, b.sy])) { col[i] = b; col[i + 1] = a; again = true; }
        }
      }
      col.forEach((p, i) => {
        p.dy = p.dy == null ? ys[i] : p.dy + (ys[i] - p.dy) * k;
        if (Math.abs(p.dy - ys[i]) > 0.4) moving = true;
        const sel = st.selected === p, now = `${lx.toFixed(1)},${p.dy.toFixed(1)},${p.sx.toFixed(1)},${p.sy.toFixed(1)},${side},${sel},${p.hid}`;
        if (p.drawn === now) return;
        p.drawn = now;
        p.el.classList.toggle('left', side < 0);
        p.el.classList.toggle('sel', sel);
        p.el.style.transform = `translate(${(side < 0 ? lx - p.w : lx).toFixed(1)}px, ${(p.dy - 11).toFixed(1)}px)`;
        const d = `M${p.sx.toFixed(1)},${p.sy.toFixed(1)} L${kx.toFixed(1)},${p.dy.toFixed(1)} H${lx.toFixed(1)}`;
        p.line.setAttribute('d', d); p.halo.setAttribute('d', d);
        p.dot.setAttribute('cx', p.sx.toFixed(1)); p.dot.setAttribute('cy', p.sy.toFixed(1));
        p.lead.classList.toggle('sel', sel); p.lead.classList.toggle('hid', !!p.hid);
      });
    }
  }

  // ---------- selection ----------
  const info = $('.ws-info');
  const partText = (p) => `${p.name}. ${p.info || ''}`;
  const wide = () => (stage.clientWidth || innerWidth) > 1000;
  function select(p, { keep = false } = {}) {
    st.selected = keep ? p : st.selected === p ? null : p;
    if (!st.selected && st.isolate) { info.hidden = true; focus(null); return; }
    highlight(st.selected);
    applyMats();
    applyIsolate();
    info.hidden = !st.selected;
    if (st.selected) {
      $('.ws-info-name').textContent = `${st.selected.n}. ${st.selected.name}`;
      $('.ws-info-text').textContent = st.selected.info || 'No description for this part yet.';
      post({ type: 'part', name: st.selected.name });
      if (st.narrate) { st.holding = true; say(partText(st.selected), () => { st.holding = false; }); }
      if (!wide()) setDetails(true);
    }
  }
  function step(d) {
    const list = parts.filter((p) => p.label || p.info);
    if (!list.length) return;
    const i = st.selected ? list.indexOf(st.selected) : -1;
    const next = list[mod(i + d, list.length)];
    if (st.isolate) focus(next); else select(next, { keep: true });
  }
  $('.ws-x').onclick = () => select(null);
  info.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => step(+b.dataset.p)));
  $('.ws-ask').onclick = () => st.selected && post({ type: 'ask', part: st.selected.name, info: st.selected.info });
  $('.ws-say').onclick = () => st.selected && say(partText(st.selected));
  $('.ws-iso').onclick = () => focus(st.isolate ? null : st.selected);
  $('.ws-back').onclick = () => focus(null);
  let toldWait = 0;
  function say(text, onEnd) {
    clearTimeout(toldWait);
    toldWait = setTimeout(() => { toast('Getting the narrator ready. The first time can take half a minute…'); clearTimeout(toastT); }, 700);
    voice.say(text, { onStart: () => { clearTimeout(toldWait); $('.ws-toast').hidden = true; }, onEnd });
  }
  let down = null;
  canvas.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    if (!st.isolate) select(partAt(e));   // alone, only Esc, the label or "Show all parts" bring the rest back
  });
  canvas.addEventListener('dblclick', (e) => { const p = partAt(e); if (p) focus(p); });
  function partAt(e) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hits = ray.intersectObject(root, true).filter((x) => isVisible(x.object) && x.object.layers.test(camera.layers) && !clipped(x.point) && partOf.has(x.object));
    return hits.length ? partOf.get(hits[0].object) : null;
  }

  // ---------- chapters ----------
  const chList = $('.ws-chapters');
  chapters.forEach((c, i) => {
    const b = h('button', 'ws-chip', `<b style="--c:${c.color}"></b>${esc(c.name)}`);
    if (c.nick) b.title = `“${c.nick}”`;
    b.onclick = () => goChapter(i);
    chList.appendChild(b);
  });
  if (!chapters.length) $('.ws-left').classList.add('empty');
  const bands = $('.ws-bands');
  chapters.forEach((c) => {
    const segs = c.to >= c.from ? [[c.from, c.to]] : [[c.from, 1], [0, c.to]];
    segs.forEach(([a, b]) => {
      const d = h('div', 'ws-band'); d.style.left = `${a * 100}%`; d.style.width = `${(b - a) * 100}%`; d.style.background = c.color;
      d.title = c.name; bands.appendChild(d);
    });
  });
  function chapterAt(t) {
    for (let i = 0; i < chapters.length; i++) if (S.inside(t, chapters[i].from, chapters[i].to)) return i;
    return chapters.length ? 0 : -1;
  }
  const chapterText = (c) => `${c.name}. ${c.text || ''}`;
  let curCh = -2;
  function showChapter(i) {
    if (i === curCh) return;
    // stages flying past too fast to read: leave the text alone instead of flickering
    const c0 = chapters[i];
    if (c0 && curCh >= 0 && st.playing && !st.tween && !st.scrubbing && !st.narrate && cyclesPerSec > 0 && mod(c0.to - c0.from, 1) / cyclesPerSec < 0.6) return;
    curCh = i;
    [...chList.children].forEach((li, j) => li.classList.toggle('on', j === i));
    const c = chapters[i];
    $('.ws-chapter-now').style.setProperty('--c', c?.color || '#0e7490');
    $('.ws-chapter-num').textContent = c ? String(i + 1).padStart(2, '0') : '';
    $('.ws-chapter-name').textContent = c ? c.name : '';
    $('.ws-chapter-text').textContent = c ? c.text || '' : '';
    post({ type: 'chapter', index: i, name: c?.name });
    if (st.narrate && c && !st.tween) narrateChapter(i);   // not while passing through on the way to another stage
  }
  // the tour: each stage is read aloud, and the machine waits at the end of a stage until the voice is done
  function narrateChapter(i) {
    st.holding = true;
    say(chapterText(chapters[i]), () => { st.holding = false; });
  }
  function goChapter(i, dir = 0) {
    if (!chapters.length) return;
    i = mod(i, chapters.length);
    const target = chapters[i].from + 0.0005;
    let d = mod(target - st.t, 1);
    if (dir < 0 || (dir === 0 && d > 0.5 && cyclic)) d = d - 1;
    if (!cyclic) d = target - st.t;
    st.tween = { from: st.t, d, k: 0, to: i };
    wake();
    if (!st.narrate) setPlaying(false);
  }

  // ---------- timeline scrub ----------
  const tl = $('.ws-timeline');
  const headMark = $('.ws-head-mark');
  function scrubTo(e) {
    const r = tl.getBoundingClientRect();
    const nt = Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width));
    let d = nt - st.t;
    if (cyclic) d = mod(d + 0.5, 1) - 0.5;
    advance(d);
  }
  tl.addEventListener('pointerdown', (e) => { st.scrubbing = true; st.tween = null; tl.setPointerCapture(e.pointerId); scrubTo(e); });
  tl.addEventListener('pointermove', (e) => st.scrubbing && scrubTo(e));
  tl.addEventListener('pointerup', () => (st.scrubbing = false));

  // ---------- transport + tools ----------
  const playBtn = $('.ws-play');
  function setPlaying(b) {
    if (b && !cyclic && st.t >= 0.999) st.t = 0;
    st.playing = b; playBtn.innerHTML = b ? ICON.pause : ICON.play;
    if (!b && !st.narrate) voice.stop();
  }
  app.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => action(b.dataset.k)));
  function setDetails(b) { st.details = b; app.classList.toggle('details-open', b); $('.ws-details').classList.toggle('on', b); }
  function action(k) {
    if (k === 'play') setPlaying(!st.playing);
    if (k === 'next') goChapter(chapterAt(st.t) + 1, 1);
    if (k === 'prev') goChapter(chapterAt(st.t) - 1, -1);
    if (k === 'reset') { if (st.isolate) focus(null); st.userMoved = false; camBack = null; refit(); resetView(true); }
    if (k === 'quiz') openQuiz();
    if (k === 'details') setDetails(!st.details);
  }
  const speeds = [0.1, 0.25, 0.5, 1];
  const spEl = $('.ws-speeds');
  speeds.forEach((s) => {
    const b = h('button', s === st.speed ? 'on' : '', `${s}×`);
    b.onclick = () => { st.speed = s; [...spEl.children].forEach((x) => x.classList.toggle('on', x === b)); };
    spEl.appendChild(b);
  });
  const pill = (k) => app.querySelector(`[data-t="${k}"]`);
  async function toggle(k, v = !st[k]) {
    st[k] = v;
    pill(k).classList.toggle('on', v);
    if (k === 'xray') { applyMats(); st.relabel = true; }
    if (k === 'sound') {
      await snd.setEnabled(v);
      if (v) showCredits(snd, $('.ws-right'));
      if (v && !hasSound) toast('This model has no sounds yet. Ask for them in Change, e.g. "add the real sounds".');
    }
    if (k === 'narrate') {
      if (v) {
        voice.tour(chapters.map(chapterText), true);
        if (!st.playing) setPlaying(true);
        goChapter(0);              // the tour starts at the beginning
      } else { clearTimeout(toldWait); $('.ws-toast').hidden = true; voice.stop(); st.holding = false; }
    }
  }
  app.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => toggle(b.dataset.t)));

  // take it apart: explode + two cuts, each with a stop at 50%
  const apart = $('.ws-apart-body');
  const explodeS = detentSlider('Explode', (v) => { st.explode = v; st.refit = st.relabel = true; }, { title: 'Pull the parts apart' });
  const cutVS = detentSlider('Vertical cut', (v) => { if (st.cutV <= 0.001) vAxis = facingAxis(); st.cutV = v; applyCuts(); }, { title: 'Slice away the half facing you' });
  const cutHS = detentSlider('Horizontal cut', (v) => { st.cutH = v; applyCuts(); }, { title: 'Slice away the top' });
  apart.append(explodeS.el, cutVS.el, cutHS.el);
  apart.appendChild(h('p', 'ws-hint', 'Each slider stops at 50%; keep dragging to go past it. Click a label to see that part alone.'));

  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    if (e.code === 'Space') { e.preventDefault(); action('play'); }
    if (e.code === 'ArrowRight' && e.target.type !== 'range') action('next');
    if (e.code === 'ArrowLeft' && e.target.type !== 'range') action('prev');
    const k = (e.key || '').toLowerCase();
    if (k === 'r') action('reset');
    if (k === 'x') toggle('xray');
    if (k === 'l') toggle('labels');
    if (k === 's') toggle('sound');
    if (k === 'n') toggle('narrate');
    if (k === 'escape') { if (st.isolate) focus(null); else select(null); }
  });

  // ---------- readouts, controls, facts ----------
  const roEl = $('.ws-readouts');
  const readouts = model.readouts || [];
  readouts.forEach((r) => { r.dd = h('dd'); roEl.append(h('dt', '', esc(r.label)), r.dd); });
  if (!readouts.length) $('.ws-readouts-wrap').hidden = true;
  const ctEl = $('.ws-controls');
  (def.controls || []).forEach((c) => {
    const row = h('label', 'ws-ctl', `<span>${esc(c.label)}</span><output></output><input type="range">`);
    const inp = row.querySelector('input'), out = row.querySelector('output');
    inp.min = c.min ?? 0; inp.max = c.max ?? 1; inp.step = c.step ?? (((c.max ?? 1) - (c.min ?? 0)) / 100); inp.value = st.controls[c.key];
    const fmt = () => (out.textContent = c.format ? c.format(+inp.value) : `${(+inp.value).toFixed(2)}${c.unit ? ` ${c.unit}` : ''}`);
    inp.oninput = () => { st.controls[c.key] = +inp.value; fmt(); };
    fmt();
    if (c.hint) row.appendChild(h('small', '', esc(c.hint)));
    ctEl.appendChild(row);
  });
  if (!def.controls?.length) $('.ws-controls-wrap').hidden = true;
  const fEl = $('.ws-facts');
  (def.facts || []).forEach((f) => fEl.append(h('dt', '', esc(f.label)), h('dd', '', esc(f.value))));
  if (!def.facts?.length) $('.ws-facts-wrap').hidden = true;

  // ---------- quiz ----------
  function openQuiz() {
    const q = $('.ws-quiz');
    let i = 0, score = 0;
    const draw = () => {
      if (i >= def.quiz.length) {
        q.innerHTML = `<div class="ws-quiz-card"><div class="ws-sec">Quiz</div><h2>${score} / ${def.quiz.length}</h2><p>${score === def.quiz.length ? 'Perfect.' : 'Step through the stages again and try once more.'}</p><button class="ws-btn" data-q="close">Close</button></div>`;
        q.querySelector('[data-q=close]').onclick = () => (q.hidden = true);
        return;
      }
      const it = def.quiz[i];
      q.innerHTML = `<div class="ws-quiz-card"><div class="ws-sec">Question ${i + 1} of ${def.quiz.length} <button class="ws-x">×</button></div><h3>${esc(it.q)}</h3><div class="ws-opts"></div><p class="ws-why"></p></div>`;
      q.querySelector('.ws-x').onclick = () => (q.hidden = true);
      const opts = q.querySelector('.ws-opts');
      it.options.forEach((o, j) => {
        const b = h('button', 'ws-opt', esc(o));
        b.onclick = () => {
          if (opts.dataset.done) return;
          opts.dataset.done = 1;
          if (j === it.answer) score++;
          b.classList.add(j === it.answer ? 'right' : 'wrong');
          opts.children[it.answer]?.classList.add('right');
          q.querySelector('.ws-why').textContent = it.why || '';
          const nx = h('button', 'ws-btn', i + 1 < def.quiz.length ? 'Next question' : 'See score');
          nx.onclick = () => { i++; draw(); };
          q.querySelector('.ws-quiz-card').appendChild(nx);
        };
        opts.appendChild(b);
      });
    };
    q.hidden = false;
    draw();
  }

  // ---------- parent messages ----------
  addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.cmd === 'play') setPlaying(true);
    if (m.cmd === 'pause') setPlaying(false);
    if (m.cmd === 'chapter') goChapter(m.index ?? 0);
    if (m.cmd === 'narrate') toggle('narrate', !!m.on);
    if (m.cmd === 'thumb') sendThumb();
    if (m.cmd === 'hush') { if (m.on) { voice.stop(); st.holding = false; } snd.hush(!!m.on); }
    if (m.cmd === 'theme' && (m.theme === 'light' || m.theme === 'dark')) setTheme(m.theme);
  });
  function sendThumb() {
    try {
      renderer.render(scene, camera);
      const w = 480, hgt = Math.round((w * canvas.height) / canvas.width) || 300;
      const c = document.createElement('canvas'); c.width = w; c.height = hgt;
      const g = c.getContext('2d'); g.fillStyle = theme === 'light' ? '#f3f2ec' : '#0b1220'; g.fillRect(0, 0, w, hgt); g.drawImage(canvas, 0, 0, w, hgt);
      post({ type: 'thumb', data: c.toDataURL('image/jpeg', 0.82) });
    } catch {}
  }

  // ---------- loop ----------
  function advance(d) {
    if (!cyclic) { const nt = Math.min(1, Math.max(0, st.t + d)); d = nt - st.t; st.t = nt; }
    else st.t = mod(st.t + d, 1);
    st.dtCycle += d;
  }
  // Draws at most 60 times a second (a 240 Hz screen would otherwise do four times the work), and stops completely
  // when nothing is moving. Anything the user does, or any camera movement, wakes it.
  function wake(ms = 500) {
    awakeTill = Math.max(awakeTill, performance.now() + ms);
    if (!looping) { looping = true; last = performance.now() - STEP; requestAnimationFrame(loop); }
  }
  function loop(now) {
    if (now >= due - 2) { due = Math.max(due + STEP, now + STEP / 2); frame(now); }
    if (st.playing || st.tween || st.scrubbing || camGoal || moving || fading.size || now < awakeTill) requestAnimationFrame(loop);
    else { looping = false; snd.frame(false, st.speed); }
  }
  for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'wheel', 'keydown', 'input', 'click', 'message', 'focus']) addEventListener(ev, (e) => { if (ev !== 'pointermove' || e.buttons) wake(); }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) snd.frame(false, st.speed); else wake(); });

  // sizes are measured when something changes size, not every frame
  let lay = null;
  const sizes = new ResizeObserver(() => { lay = null; wake(); });
  ['.ws-stage', '.ws-head', '.ws-left', '.ws-right', '.ws-bar'].forEach((q) => sizes.observe($(q)));
  function measure() {
    const W = stage.clientWidth, H = stage.clientHeight;
    renderer.setSize(W, H, false);
    leaders.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const isWide = W > 1000;
    app.classList.toggle('narrow', !isWide);
    const left = $('.ws-left'), right = $('.ws-right');
    const freeL = isWide && !left.classList.contains('empty') ? left.getBoundingClientRect().right + 8 : 0;
    const freeR = isWide || st.details ? right.getBoundingClientRect().left - 8 : W;
    const freeT = Math.min(H * 0.3, $('.ws-head').getBoundingClientRect().bottom + 8);
    const capTop = !isWide && !left.classList.contains('empty') ? left.getBoundingClientRect().top : Infinity;
    const freeB = Math.min($('.ws-bar').getBoundingClientRect().top, capTop) - 8;
    lay = { W, H, freeL, freeR, freeT, freeB };
    const key2 = `${W}x${H}:${Math.round(freeL)}:${Math.round(freeR)}:${Math.round(freeT)}:${Math.round(freeB)}`;
    if (key2 === st.layoutKey) return;
    st.layoutKey = key2;
    st.relabel = true;
    free = { l: freeL, r: freeR, t: freeT, b: freeB };
    camera.aspect = W / H;
    camera.setViewOffset(W, H, W / 2 - (freeL + freeR) / 2, H / 2 - (freeT + freeB) / 2, W, H);
    camera.updateProjectionMatrix();
    if (!st.userMoved) resetView();
  }
  st.camMoved = 1;
  // an engine has a flywheel: the picture speeds up and slows down with the sound (sound.js uses the same lags)
  const hasEngine = /S\.sound\.engine/.test(String(def.build));
  let rateNow = null;
  // An engine turns on screen in step with the rpm you hear, 45 times slower so that the parts can still be followed:
  // idle is a lazy turn every 3 to 4 seconds, full throttle about two turns a second. A guided tour keeps its calm pace.
  const SHOWN = def.slower || 45, revsPerCycle = def.revs || 2;
  let cyclesPerSec = 0;
  let labelled = 0, shownHead = '', roTimer = 0, frames = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (fading.size || parts.some((p) => p.away)) runFades(dt);
    st.dt = dt;
    st.prevT = st.t;
    if (st.tween) {
      st.tween.k = Math.min(1, st.tween.k + dt / 0.7);
      const e = st.tween.k < 0.5 ? 2 * st.tween.k ** 2 : 1 - (-2 * st.tween.k + 2) ** 2 / 2;
      const want = st.tween.from + st.tween.d * e;
      advance(cyclic ? mod(want - st.t + 0.5, 1) - 0.5 : want - st.t);
      if (st.tween.k >= 1) { const i = st.tween.to; st.tween = null; if (st.narrate) narrateChapter(i); }
    } else if (st.playing && !st.scrubbing) {
      const rpm = snd.mainRpm;
      const rateTo = rpm && !st.narrate ? (Math.min(rpm / 60 / SHOWN, 2.5) / revsPerCycle) * duration
        : typeof model.rate === 'function' ? Math.max(0, model.rate(sPublic)) : 1;
      rateNow = rateNow === null || !hasEngine ? rateTo : rateNow + (rateTo - rateNow) * (1 - Math.exp(-dt / (rateTo > rateNow ? 0.3 : 0.65)));
      const rate = rateNow;
      cyclesPerSec = (st.speed * rate) / duration;
      const d = (dt / duration) * st.speed * rate;
      // narrated tour: wait at the end of a stage until its explanation has been read
      const holdHere = st.narrate && st.holding && chapters.length && chapterAt(mod(st.t + d, 1)) !== chapterAt(st.t);
      if (!holdHere) advance(d);
      if (!cyclic && st.t >= 1) setPlaying(false);
    }
    st.time += st.dtCycle;

    parts.forEach((p) => { if (p.applied.lengthSq()) { p.obj.position.sub(p.applied); p.applied.set(0, 0, 0); } });
    model.update(st.t, sPublic);
    swapped.forEach(([, orig, hm]) => { if (orig.color) hm.color.copy(orig.color); });
    if (st.explode > 0 || parts.some((p) => p.away)) {
      root.updateMatrixWorld(true);
      parts.forEach((p) => {
        if (p.away) {
          const par = p.obj.parent;
          p.obj.localToWorld(tmpW.copy(p.anchor));
          const dir = tmpW.clone().sub(awayFrom);
          if (dir.lengthSq() < 1e-9) dir.set(0, 1, 0);
          p.obj.getWorldPosition(tmpW);
          const a = par.worldToLocal(tmpW.clone());
          p.applied.copy(par.worldToLocal(tmpW.addScaledVector(dir.normalize(), ease(p.away) * radius * 0.45)).sub(a));
        }
        if (st.explode <= 0) { p.obj.position.add(p.applied); return; }
        if (p.explode.lengthSq()) p.applied.addScaledVector(p.explode, st.explode * radius * 0.6);
        else if (p.auto) {
          // move along a world direction, converted into the part's parent space
          const par = p.obj.parent;
          p.obj.getWorldPosition(tmpW);
          const a = par.worldToLocal(tmpW.clone());
          const b = par.worldToLocal(tmpW.addScaledVector(p.auto, st.explode * radius * 0.75));
          p.applied.add(b.sub(a));
        }
        p.obj.position.add(p.applied);
      });
    }
    if (st.refit) { st.refit = false; refit(); if (!st.userMoved) resetView(true); }
    st.dtCycle = 0;
    snd.frame(st.playing && !(st.holding && st.narrate), st.speed);

    if (!lay) measure();
    const { W, H, freeL, freeR, freeT, freeB } = lay;
    if (camGoal && !st.dragging) {
      const k = Math.min(1, dt * 5);
      camera.position.lerp(camGoal.pos, k); controls.target.lerp(camGoal.target, k);
      if (camera.position.distanceTo(camGoal.pos) < radius * 0.002) camGoal = null;
    }
    if (st.dragging) camGoal = null;
    controls.update();
    renderer.render(scene, camera);

    // look again for the best label spots once the view has settled, and now and then while the machine runs
    if (st.labels && !fading.size && !camGoal && now - st.camMoved > 140 && (st.relabel || st.camMoved > labelled || (st.playing && now - labelled > 1500))) { labelled = now; st.relabel = false; findAnchors(); }
    layoutLabels(W, H, freeL, freeR, freeT, freeB, dt);
    showChapter(chapterAt(st.t));
    const hp = `${(st.t * 100).toFixed(2)}%`;
    if (hp !== shownHead) headMark.style.left = shownHead = hp;
    roTimer += dt;
    if (roTimer > 0.1) {
      roTimer = 0;
      readouts.forEach((r) => {
        let v; try { v = r.value(st.t, sPublic); } catch (e) { v = '—'; }
        if (v && typeof v === 'object') { r.dd.textContent = v.text; r.dd.className = v.cls || ''; } else { r.dd.textContent = v; r.dd.className = ''; }
      });
    }
    frames++;
    if (frames === 3) { post({ type: 'ready', parts: parts.length, chapters: chapters.length, title: document.title, sound: hasSound }); if (chapters.length) voice.tour(chapters.map(chapterText)); }
    if (frames === 40) sendThumb();
  }
  looping = false; wake(1500);

  window.__workshop = { st, snd, model, def, S, scene, camera, controls, goChapter, setPlaying, select, focus, toggle, parts, setTheme, sliders: { explode: explodeS, cutV: cutVS, cutH: cutHS } };
}
