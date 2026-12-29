// Workshop parts kit. No DOM here: it runs in the browser (studio.js) and in Node (check.mjs),
// so a generated model can be built and animated headless to catch errors before anyone sees it.
//
// makeKit(THREE, root) -> S, the object every model's build(S) receives. See API.md.

export function makeKit(THREE, root) {
  const parts = [];          // registered (named) parts, in build order
  const flows = [];

  // ---------- materials ----------
  function mat(color, o = {}) {
    const m = new THREE.MeshStandardMaterial({
      color,
      metalness: o.metalness ?? 0.35,
      roughness: o.roughness ?? 0.45,
      transparent: (o.opacity ?? 1) < 1,
      opacity: o.opacity ?? 1,
      side: o.side ?? THREE.FrontSide,
      emissive: o.emissive ?? 0x000000,
      emissiveIntensity: o.emissiveIntensity ?? 1,
      depthWrite: (o.opacity ?? 1) >= 1,
    });
    m.userData.baseColor = new THREE.Color(color);
    m.userData.baseOpacity = m.opacity;
    return m;
  }
  const M = {
    steel: mat(0x9aa6b6, { metalness: 0.7, roughness: 0.32 }),
    alloy: mat(0xc9d1dc, { metalness: 0.55, roughness: 0.38 }),
    dark: mat(0x566173, { metalness: 0.6, roughness: 0.45 }),
    iron: mat(0x6b7382, { metalness: 0.5, roughness: 0.6 }),
    brass: mat(0xc9a24f, { metalness: 0.75, roughness: 0.3 }),
    copper: mat(0xc7804a, { metalness: 0.75, roughness: 0.3 }),
    gold: mat(0xe2b84a, { metalness: 0.85, roughness: 0.25 }),
    rubber: mat(0x30353d, { metalness: 0.0, roughness: 0.9 }),
    plastic: mat(0xe6e9ee, { metalness: 0.0, roughness: 0.55 }),
    glass: mat(0x8fd3ff, { metalness: 0.1, roughness: 0.05, opacity: 0.16, side: THREE.DoubleSide }),
    accent: mat(0x22d3ee, { metalness: 0.2, roughness: 0.4, emissive: 0x0a3a44 }),
    red: mat(0xef4444, { metalness: 0.1, roughness: 0.5 }),
    orange: mat(0xf97316, { metalness: 0.1, roughness: 0.5 }),
    yellow: mat(0xf5b70b, { metalness: 0.1, roughness: 0.5 }),
    green: mat(0x22c55e, { metalness: 0.1, roughness: 0.5 }),
    blue: mat(0x3b82f6, { metalness: 0.1, roughness: 0.5 }),
    purple: mat(0xa855f7, { metalness: 0.1, roughness: 0.5 }),
    tissue: mat(0xd0545e, { metalness: 0.0, roughness: 0.7 }),
  };
  const plastic = (color, o) => mat(color, { metalness: 0, roughness: 0.55, ...o });
  const translucent = (color, opacity = 0.3) => mat(color, { metalness: 0, roughness: 0.2, opacity, side: THREE.DoubleSide });

  // Phase colours: the same four hues mean the same thing everywhere on a page.
  const HUES = ['#3b82f6', '#f59e0b', '#ef4444', '#94a3b8', '#22c55e', '#a855f7'];

  const edgeMat = new THREE.LineBasicMaterial({ color: 0x0b1220, transparent: true, opacity: 0.55 });

  // ---------- parts ----------
  function register(obj, o) {
    if (o.name) {
      obj.name = o.name;
      parts.push({
        obj,
        name: o.name,
        info: o.info || '',
        explode: new THREE.Vector3(...(o.explode || [0, 0, 0])),
        label: o.label !== false,
        applied: new THREE.Vector3(),
      });
    }
    (o.parent || root).add(obj);
    if (o.position) obj.position.set(...o.position);
    if (o.rotation) obj.rotation.set(...o.rotation);
    return obj;
  }

  /** A solid: mesh + ink feature edges. o: { name, info, explode:[x,y,z], parent, position, rotation, edges, label } */
  function part(geo, material = M.steel, o = {}) {
    const mesh = new THREE.Mesh(geo, material);
    if (o.edges !== false && geo.attributes?.position?.count < 60000) {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, o.edgeAngle ?? 28), edgeMat);
      e.userData.isEdge = true;
      e.raycast = () => {};
      mesh.add(e);
    }
    return register(mesh, o);
  }

  /** A group that moves as one and can be a named, clickable part. */
  function group(o = {}) {
    return register(new THREE.Group(), o);
  }

  // ---------- geometry ----------
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const cyl = (r, h, seg = 40, r2) => new THREE.CylinderGeometry(r, r2 ?? r, h, seg);
  const sphere = (r, seg = 32) => new THREE.SphereGeometry(r, seg, Math.max(8, seg >> 1));
  const torus = (r, tube, seg = 48) => new THREE.TorusGeometry(r, tube, 12, seg);
  const cone = (r, h, seg = 32) => new THREE.ConeGeometry(r, h, seg);

  /** Hollow tube (pipe, cylinder liner) along Y: outer radius r, inner radius ri, height h. */
  function pipe(r, ri, h, seg = 48) {
    const s = new THREE.Shape();
    s.absarc(0, 0, r, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, ri, 0, Math.PI * 2, true);
    s.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: seg });
    g.rotateX(-Math.PI / 2);
    g.translate(0, -h / 2, 0);
    return g;
  }

  /** Bent tube along points [[x,y,z],...]. */
  function tube(points, r = 0.05, seg = 64) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    return new THREE.TubeGeometry(curve, seg, r, 12, false);
  }

  /** Spur gear in the XY plane, axis along Z, centred. r = pitch radius. */
  function gear(r, teeth = 20, thickness = 0.1, o = {}) {
    const depth = o.toothDepth ?? Math.min(r * 0.18, (Math.PI * 2 * r) / teeth * 0.45);
    const hole = o.hole ?? r * 0.18;
    const s = new THREE.Shape();
    const ro = r + depth * 0.5, rr = r - depth * 0.6;
    for (let i = 0; i < teeth; i++) {
      const a = (i / teeth) * Math.PI * 2, st = (Math.PI * 2) / teeth;
      const pts = [[rr, a], [ro, a + st * 0.22], [ro, a + st * 0.48], [rr, a + st * 0.7]];
      pts.forEach(([rad, ang], j) => {
        const x = Math.cos(ang) * rad, y = Math.sin(ang) * rad;
        if (i === 0 && j === 0) s.moveTo(x, y); else s.lineTo(x, y);
      });
    }
    s.closePath();
    if (hole > 0) {
      const h = new THREE.Path();
      h.absarc(0, 0, hole, 0, Math.PI * 2, true);
      s.holes.push(h);
    }
    if (o.spokes) {
      const n = o.spokes, rin = hole * 1.8, rout = rr * 0.78;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2 + 0.25, a1 = ((i + 1) / n) * Math.PI * 2 - 0.25;
        const w = new THREE.Path();
        w.moveTo(Math.cos(a0) * rin, Math.sin(a0) * rin);
        w.absarc(0, 0, rout, a0, a1, false);
        w.lineTo(Math.cos(a1) * rin, Math.sin(a1) * rin);
        w.absarc(0, 0, rin, a1, a0, true);
        s.holes.push(w);
      }
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false, curveSegments: 6 });
    g.translate(0, 0, -thickness / 2);
    return g;
  }

  /** Coil spring along +Y from 0 to 1 (unit length): set mesh.scale.y = length to compress it. */
  function spring(r = 0.1, turns = 8, wire = 0.015) {
    const pts = [];
    const n = turns * 24;
    for (let i = 0; i <= n; i++) {
      const a = (i / 24) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * r, i / n, Math.sin(a) * r));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, wire, 8, false);
  }

  /** A flat profile extruded along Z: points [[x,y],...] (closed), thickness d. */
  function extrude(points, d = 0.1, o = {}) {
    const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: !!o.bevel, bevelSize: o.bevel || 0, bevelThickness: o.bevel || 0, bevelSegments: 2 });
    g.translate(0, 0, -d / 2);
    return g;
  }

  /** Turned (lathe) shape around Y from a profile [[radius, y], ...]. */
  function lathe(profile, seg = 48) {
    return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  }

  // ---------- flows (particles along a path) ----------
  /** Dots moving along a path. f.advance(fraction of the path), f.points.visible, f.mat.color/opacity. */
  function flow(points, o = {}) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    // the path is measured once: finding a point on a curve is slow, and every dot moves every frame
    const LUT = 240, lut = new Float32Array((LUT + 1) * 3);
    for (let i = 0; i <= LUT; i++) curve.getPointAt(i / LUT).toArray(lut, i * 3);
    const count = o.count ?? 40;
    const pos = new Float32Array(count * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: o.color ?? 0x60a5fa, size: o.size ?? 0.05, transparent: true, opacity: o.opacity ?? 0.9, depthWrite: false });
    const pts = new THREE.Points(geo, m);
    pts.raycast = () => {};
    pts.frustumCulled = false;
    (o.parent || root).add(pts);
    const seeds = Array.from({ length: count }, (_, i) => i / count + Math.random() * (0.6 / count));
    const jitter = o.spread ?? 0.02;
    const off = Array.from({ length: count }, () => [rand(-1, 1) * jitter, rand(-1, 1) * jitter, rand(-1, 1) * jitter]);
    let u = 0;
    function place() {
      for (let i = 0; i < count; i++) {
        const w = mod(seeds[i] + u, 1) * LUT, a = Math.min(LUT - 1, Math.floor(w)), f = w - a;
        for (let c = 0; c < 3; c++) { const q = lut[a * 3 + c]; pos[i * 3 + c] = q + (lut[a * 3 + 3 + c] - q) * f + off[i][c]; }
      }
      geo.attributes.position.needsUpdate = true;
    }
    place();
    const f = { points: pts, mat: m, curve, advance(df) { if (!df) return; u = mod(u + df, 1); if (pts.visible) place(); }, set visible(b) { pts.visible = b; }, get visible() { return pts.visible; } };
    flows.push(f);
    return f;
  }

  /** Lerp a material's colour from its base toward `to` by k (0..1). Use for heat, pressure, charge. */
  function tint(material, k, to = 0xff3b1f) {
    const base = material.userData.baseColor || material.color.clone();
    material.color.copy(base).lerp(new THREE.Color(to), clamp01(k));
  }

  // ---------- math ----------
  const D2R = Math.PI / 180;
  function mod(a, n) { return ((a % n) + n) % n; }
  function clamp01(x) { return Math.min(1, Math.max(0, x)); }
  function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
  function mix(a, b, k) { return a + (b - a) * k; }
  function smooth(e0, e1, x) { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  /** 0..1 progress of t through [a, b) on a 0..1 cycle (wraps when b < a), else 0 before / 1 after. */
  function within(t, a, b) {
    if (b >= a) return clamp01((t - a) / (b - a));
    const len = 1 - a + b; const d = mod(t - a, 1);
    return clamp01(d / len);
  }
  /** True while t is inside [a, b) on a 0..1 cycle (wraps when b < a). */
  function inside(t, a, b) { return b >= a ? t >= a && t < b : t >= a || t < b; }
  /** Smooth bump that is 0 outside [a, b] and rises to 1 in the middle. */
  function bump(t, a, b) { if (!inside(t, a, b)) return 0; return Math.sin(Math.PI * within(t, a, b)); }
  /** Piston distance from the crank centre for crank angle `a` (radians), crank radius r, rod length l. */
  function sliderCrank(a, r, l) { return r * Math.cos(a) + Math.sqrt(Math.max(0, l * l - (r * Math.sin(a)) ** 2)); }

  const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  // ---------- sound ----------
  // Silent stand-in (Node checker). The page runtime swaps in real Web Audio with the same calls:
  //   S.sound.play(kind, { gain, pitch, pan })   one-shot; call it when the event happens in update()
  //   const h = S.sound.loop(kind, { gain, pitch }); h.set({ gain, pitch }) every frame
  //   const e = S.sound.engine('v6'); e.set({ rpm, load, gain }) every frame: a recorded engine at that speed
  const silentLoop = { set() {}, stop() {} };
  const sound = { play() {}, loop() { return silentLoop; }, engine() { return silentLoop; }, enabled: false };

  return {
    THREE, root, M, mat, plastic, translucent, HUES,
    part, group, box, cyl, sphere, torus, cone, pipe, tube, gear, spring, extrude, lathe, flow, tint, sound,
    D2R, mod, clamp01, clamp, mix, smooth, rand, within, inside, bump, sliderCrank, v3,
    _parts: parts, _flows: flows, _edgeMat: edgeMat,
  };
}
