// Workshop sound. Two sources, one interface:
//  - real recordings (runtime/sounds, listed with their authors in sounds.json): engines, turbine whine, electric
//    motors, air, steam, clicks, ticks, bells... Only the files a page really uses are fetched, when Sound is turned on.
//  - small Web Audio synths for the electronic sounds (buzz, beep) and as a stand-in while a recording is loading.
// Everything is driven by the model: one-shots at the moment an event happens, loops whose pitch and volume are set
// every frame, and engine(type) which plays a recorded engine at a given rpm and load.
//
// One-shots: click thock clack tick bang pop hiss clunk chime buzz whoosh spark beep relay chuff ratchet
// Loops:     whine hum rumble air whir buzz motor steam
// Engines:   v6 v8 i4 i6 single twin diesel
const DIR = new URL('./sounds/', import.meta.url);
const EDITION = 2;   // raise it when a recording changes: the app keeps the files for a day
const CYL = { single: 1, twin: 2, i3: 3, i4: 4, boxer: 4, i6: 6, v6: 6, v8: 8, v10: 10, v12: 12, diesel: 6, rotary: 4 };

/** `offline`: an OfflineAudioContext, to render the page's sound to a file (tests). */
export function makeSound(offline = null) {
  let ctx = null, master = null, noise = null;
  let enabled = false;
  let playFactor = 1;      // the page's playback speed: every sound follows it, pause silences loops
  let running = true;
  const loops = new Set();
  const engines = [];      // what each engine was last told to do, also while sound is off
  let book = null;         // sounds.json, once read
  const bufs = new Map();  // file -> AudioBuffer (or 'loading' / 'missing')
  const wanted = new Set(); // what this page has asked for, so it can be fetched the moment sound is switched on

  function files(id) {
    if (!book) return [];
    const [what, kind] = id.split(':');
    if (what === 'shot') return book.shots[kind]?.files || [];
    if (what === 'loop') return book.loops[kind] ? [book.loops[kind].file] : [];
    return bank(kind).layers.map((l) => l.file);
  }
  const bank = (type) => book.engines[type] || book.engines[book.like[type]] || book.engines.i4 || Object.values(book.engines)[0];
  async function fetchAll(id) {
    if (!ctx) return;
    if (!book) {
      book = await (book_ ??= fetch(new URL('sounds.json', DIR)).then((r) => r.json()).catch(() => ({ shots: {}, loops: {}, engines: {}, like: {} })));
    }
    for (const f of files(id)) if (!bufs.has(f)) {
      bufs.set(f, 'loading');
      fetch(new URL(`${f}?v=${EDITION}`, DIR)).then((r) => { if (!r.ok) throw 0; return r.arrayBuffer(); }).then((b) => ctx.decodeAudioData(b)).then((b) => bufs.set(f, b)).catch(() => bufs.set(f, 'missing'));
    }
  }
  let book_ = null;
  const need = (id) => { if (wanted.has(id)) return; wanted.add(id); if (enabled) fetchAll(id); };
  const ready = (id) => { const l = files(id); return l.length > 0 && l.every((f) => bufs.get(f) instanceof AudioBuffer); };

  function init() {
    if (ctx) return true;
    try {
      ctx = offline || new (window.AudioContext || window.webkitAudioContext)();
    } catch { return false; }
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master = ctx.createGain(); master.gain.value = 0;
    master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }

  const now = () => ctx.currentTime;
  function env(g, t0, a, peak, decay) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + decay);
  }
  function out(pan = 0) {
    const g = ctx.createGain();
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p).connect(master); }
    else g.connect(master);
    return g;
  }
  function burst(t0, { type = 'bandpass', f = 1000, f2, q = 1, gain = 0.5, a = 0.002, decay = 0.05, pan = 0 }) {
    const src = ctx.createBufferSource(); src.buffer = noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t0); fl.Q.value = q;
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + a + decay);
    const g = out(pan); env(g, t0, a, gain, decay);
    src.connect(fl).connect(g);
    src.start(t0, Math.random()); src.stop(t0 + a + decay + 0.05);
  }
  function tone(t0, { wave = 'sine', f = 440, f2, gain = 0.4, a = 0.002, decay = 0.1, pan = 0 }) {
    const o = ctx.createOscillator(); o.type = wave; o.frequency.setValueAtTime(f, t0);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + a + decay);
    const g = out(pan); env(g, t0, a, gain, decay);
    o.connect(g); o.start(t0); o.stop(t0 + a + decay + 0.05);
  }

  const shots = {
    click: (t, k, p, pan) => { burst(t, { type: 'highpass', f: 2500 * p, gain: 0.55 * k, decay: 0.012, pan }); tone(t, { f: 3400 * p, gain: 0.25 * k, decay: 0.018, pan }); },
    thock: (t, k, p, pan) => { tone(t, { f: 210 * p, f2: 95 * p, gain: 0.6 * k, decay: 0.07, pan }); burst(t, { type: 'lowpass', f: 1400 * p, gain: 0.35 * k, decay: 0.03, pan }); },
    clack: (t, k, p, pan) => { burst(t, { f: 1300 * p, q: 2, gain: 0.6 * k, decay: 0.04, pan }); tone(t, { f: 620 * p, f2: 380 * p, gain: 0.2 * k, decay: 0.04, pan }); },
    tick: (t, k, p, pan) => { tone(t, { f: 4200 * p, gain: 0.25 * k, decay: 0.008, pan }); burst(t, { type: 'highpass', f: 6000, gain: 0.25 * k, decay: 0.006, pan }); },
    bang: (t, k, p, pan) => { burst(t, { type: 'lowpass', f: 1800 * p, f2: 140, q: 0.7, gain: 0.9 * k, a: 0.003, decay: 0.16, pan }); tone(t, { f: 85 * p, f2: 42 * p, gain: 0.8 * k, a: 0.003, decay: 0.12, pan }); },
    pop: (t, k, p, pan) => { tone(t, { f: 420 * p, f2: 160 * p, gain: 0.45 * k, decay: 0.05, pan }); burst(t, { f: 900 * p, gain: 0.3 * k, decay: 0.03, pan }); },
    hiss: (t, k, p, pan) => burst(t, { f: 3200 * p, q: 0.8, gain: 0.35 * k, a: 0.02, decay: 0.25, pan }),
    clunk: (t, k, p, pan) => { tone(t, { f: 140 * p, f2: 80 * p, gain: 0.6 * k, decay: 0.09, pan }); burst(t, { type: 'lowpass', f: 700 * p, gain: 0.45 * k, decay: 0.06, pan }); },
    chime: (t, k, p, pan) => { tone(t, { f: 880 * p, gain: 0.25 * k, decay: 0.7, pan }); tone(t, { f: 1320 * p, gain: 0.12 * k, decay: 0.5, pan }); },
    buzz: (t, k, p, pan) => tone(t, { wave: 'sawtooth', f: 220 * p, gain: 0.18 * k, a: 0.005, decay: 0.14, pan }),
    whoosh: (t, k, p, pan) => burst(t, { f: 400 * p, f2: 1800 * p, q: 0.9, gain: 0.35 * k, a: 0.06, decay: 0.3, pan }),
    spark: (t, k, p, pan) => { for (let i = 0; i < 3; i++) burst(t + i * 0.004, { type: 'highpass', f: 5000 * p, gain: 0.3 * k, decay: 0.006, pan }); },
    beep: (t, k, p, pan) => tone(t, { wave: 'square', f: 1000 * p, gain: 0.12 * k, a: 0.004, decay: 0.12, pan }),
    relay: (t, k, p, pan) => { burst(t, { type: 'highpass', f: 1800 * p, gain: 0.5 * k, decay: 0.02, pan }); tone(t, { f: 900 * p, f2: 500 * p, gain: 0.2 * k, decay: 0.03, pan }); },
  };

  // a recorded one-shot: a different take each time, with a hair of variation, so repeats do not sound like a machine gun
  function sample(kind, k, o) {
    const e = book.shots[kind], b = bufs.get(e.files[Math.floor(Math.random() * e.files.length)]);
    const s = ctx.createBufferSource(); s.buffer = b;
    s.playbackRate.value = Math.max(0.3, Math.min(3, (o.pitch ?? 1) * Math.pow(playFactor, 0.3) * (0.985 + Math.random() * 0.03)));
    const g = out(o.pan || 0); g.gain.value = k * (e.gain ?? 0.8);
    s.connect(g); s.start();
    s.onended = () => g.disconnect();
  }

  function play(kind, o = {}) {
    need('shot:' + kind);
    if (!enabled || !ctx || !running || (ctx.state !== 'running' && !offline)) return;
    const fn = shots[kind] || shots.click;
    const k = Math.max(0, Math.min(1.5, o.gain ?? 0.8));
    if (ready('shot:' + kind)) { sample(kind, k, o); return; }
    const p = Math.max(0.2, (o.pitch ?? 1) * (0.6 + 0.4 * playFactor));
    try { fn(now(), k, p, o.pan || 0); } catch {}
  }

  const looped = (e, buffer) => { const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.loopStart = e.from; s.loopEnd = e.from + e.len; return s; };

  // Where each firing starts inside a layer's loop, so that a single one can be cut out and played alone.
  function beats(l, buffer) {
    const d = buffer.getChannelData(0), sr = buffer.sampleRate, T = sr / l.fire, list = [];
    const w = Math.round(sr * 0.003);
    for (let n = 0; n < Math.floor(l.len * l.fire) - 3 && n < 60; n++) {
      const a = Math.round(l.from * sr + n * T);
      let best = 0, at = a;
      for (let i = a; i < a + T; i += w) { let e = 0; for (let j = i; j < i + w; j += 2) e += Math.abs(d[j] || 0); if (e > best) { best = e; at = i; } }
      list.push(Math.max(0, at / sr - 0.004));
    }
    return list.length ? list : [l.from];
  }

  // A recorded engine. Each layer is the real engine held at one speed, and we know how often its cylinders fire there.
  // What you hear is the machine you see: rpm x playback speed. The layer nearest that firing rate plays, pitched to it.
  // Below what the engine could really idle at (slow motion) the firings come apart and are played one by one, so the
  // engine slows down without turning into a slowed-down tape. It has a flywheel: revs climb and fall, they never jump.
  const lagUp = 0.3, lagDown = 0.65;
  function makeEngine(type) {
    const b = bank(type), cyl = CYL[type] || b.cyl || 4, perRev = b.twoStroke ? cyl : cyl / 2;
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2500; tone.Q.value = 0.3;
    // phones and camera mics lose the low end that you feel next to a real engine: give some back
    const body = ctx.createBiquadFilter(); body.type = 'lowshelf'; body.frequency.value = 180; body.gain.value = 5;
    const g = ctx.createGain(); g.gain.value = 0; tone.connect(body).connect(g).connect(master);
    const ls = b.layers.map((l) => { const s = looped(l, bufs.get(l.file)), a = ctx.createGain(); a.gain.value = 0; s.connect(a).connect(tone); s.start(0, l.from + Math.random() * l.len); return { l, s, a }; });
    const low = b.layers[0], lowBuf = bufs.get(low.file), starts = beats(low, lowBuf);
    const calm = low.fire * 0.62;                                          // the slowest this recording can run and still sound like itself
    const want = { rpm: 900, load: 0.3, gain: 1 };
    let rpm = 0, speed = 0, last = now(), wander = 0, next = 0, count = 0;
    function firing(at, fire, k) {
      const s = ctx.createBufferSource(), a = ctx.createGain(), c = count++ % cyl;
      const rate = 0.8 * (1 + 0.05 * Math.sin(c * 2.4)) * (0.98 + Math.random() * 0.04);   // no two cylinders sound quite alike
      const len = Math.min(0.32, Math.max(1.7 / (low.fire * rate), 0.6 / fire));
      s.buffer = lowBuf; s.playbackRate.value = rate;
      const v = k * (0.88 + Math.random() * 0.24);
      a.gain.setValueAtTime(0.0001, at);
      a.gain.linearRampToValueAtTime(v, at + 0.005);
      a.gain.setValueAtTime(v, at + len * 0.35);
      a.gain.exponentialRampToValueAtTime(0.0005, at + len);
      s.connect(a).connect(tone);
      s.start(at, starts[Math.floor(Math.random() * starts.length)]); s.stop(at + len + 0.01);
      s.onended = () => a.disconnect();
    }
    const h = {
      kind: type,
      set(o = {}) { Object.assign(want, o); },
      stop() { try { ls.forEach(({ s }) => s.stop()); g.disconnect(); } catch {} loops.delete(h); },
      /** what it is doing right now, for tests */
      get state() { return { rpm, speed, fire: (rpm / 60) * perRev * speed }; },
      tick() {
        const t = now(), dt = Math.min(0.1, Math.max(0, t - last)); last = t;
        if (!rpm) { rpm = want.rpm; speed = playFactor; }
        const pull = Math.max(-1, Math.min(1, (want.rpm - rpm) / 900));     // speeding up or being let go
        rpm += (want.rpm - rpm) * (1 - Math.exp(-dt / (want.rpm > rpm ? lagUp : lagDown)));
        speed += (playFactor - speed) * (1 - Math.exp(-dt / 0.18));
        const load = Math.max(0, Math.min(1, want.load + (pull > 0 ? 0.3 : 0.45 * want.load) * pull));
        wander += (Math.random() - 0.5) * 0.006; wander *= 0.97;           // no real engine holds perfectly still, least of all at idle
        const fire = Math.max(0.3, (rpm / 60) * perRev * speed) * (1 + wander * (1.4 - load));
        const x = Math.log(fire), at = ls.map(({ l }) => Math.log(l.fire));
        let i = at.findIndex((v) => v >= x); if (i < 0) i = at.length;
        let k = i === 0 ? 1 : i === at.length ? 0 : (x - at[i - 1]) / (at[i] - at[i - 1]);
        k = Math.max(0, Math.min(1, (k - 0.5) * 2.2 + 0.5));               // two recordings at once sound like two engines: overlap briefly
        const apart = Math.max(0, Math.min(1, (calm - fire) / (calm * 0.18)));   // 0 = running, 1 = separate firings
        ls.forEach(({ l, s, a }, n) => {
          const w = n === i - 1 ? Math.cos(k * Math.PI / 2) : n === i ? Math.sin(k * Math.PI / 2) : 0;
          a.gain.setTargetAtTime(w * Math.cos(apart * Math.PI / 2), t, 0.05);
          const r = fire / l.fire;                                         // beyond the fastest recording the pitch rises gently, never to a squeak
          s.playbackRate.setTargetAtTime(Math.max(0.6, r > 1 && n === ls.length - 1 ? Math.pow(r, 0.55) : Math.min(r, 2)), t, 0.03);
        });
        if (apart > 0 && enabled && running) {
          if (next < t) next = t + 0.01;
          while (next < t + 0.09) { firing(next, fire, 0.7 * Math.sin(apart * Math.PI / 2)); next += (1 / fire) * (0.98 + Math.random() * 0.04); }
          next = Math.min(next, t + 1.2 / fire);                           // sped up while waiting for a slow firing: do not keep waiting
        } else next = 0;
        tone.frequency.setTargetAtTime(900 * Math.pow(14, 0.3 + 0.7 * load), t, 0.08);
        g.gain.setTargetAtTime(enabled && running ? Math.max(0, Math.min(1.2, want.gain)) * (0.38 + 0.62 * load) * (b.gain ?? 0.8) : 0, t, 0.07);
      },
    };
    loops.add(h);
    return h;
  }

  function makeLoop(kind) {
    const g = ctx.createGain(); g.gain.value = 0; g.connect(master);
    const nodes = [], oscs = [];
    let base = 1;
    if (ready('loop:' + kind)) {
      const e = book.loops[kind], s = looped(e, bufs.get(e.file)); s.connect(g); s.start(0, e.from + Math.random() * e.len);
      const want = { gain: 0, pitch: 1 };
      const h = {
        kind,
        set(o = {}) { if (o.gain != null) want.gain = o.gain; if (o.pitch != null) want.pitch = o.pitch; },
        stop() { try { s.stop(); g.disconnect(); } catch {} loops.delete(h); },
        tick() {
          s.playbackRate.setTargetAtTime(Math.max(0.2, Math.min(3, want.pitch * Math.pow(playFactor, 0.6))), now(), 0.15);
          g.gain.setTargetAtTime(enabled && running ? Math.max(0, Math.min(1.2, want.gain)) * (e.gain ?? 0.6) : 0, now(), 0.06);
        },
      };
      loops.add(h);
      return h;
    }
    const osc = (wave, f, amp) => { const o = ctx.createOscillator(); o.type = wave; o.frequency.value = f; const a = ctx.createGain(); a.gain.value = amp; o.connect(a); oscs.push([o, f]); nodes.push(o); return a; };
    const noiseSrc = (type, f, q = 0.7) => { const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; s.connect(fl); nodes.push(s); return [fl, fl.frequency, f]; };
    const filt = [];
    if (kind === 'whine') { osc('sine', 900, 0.5).connect(g); osc('sine', 1800, 0.18).connect(g); osc('triangle', 2700, 0.05).connect(g); base = 0.12; }
    else if (kind === 'hum' || kind === 'motor') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; osc('sawtooth', kind === 'motor' ? 180 : 100, 0.5).connect(lp); osc('sine', kind === 'motor' ? 360 : 200, 0.3).connect(lp); lp.connect(g); base = 0.14; }
    else if (kind === 'rumble') { const [fl, fr, f] = noiseSrc('lowpass', 160); fl.connect(g); filt.push([fr, f]); osc('sine', 48, 0.6).connect(g); base = 0.35; }
    else if (kind === 'air') { const [fl, fr, f] = noiseSrc('bandpass', 1100, 0.6); fl.connect(g); filt.push([fr, f]); base = 0.3; }
    else if (kind === 'whir') { const [fl, fr, f] = noiseSrc('bandpass', 700, 2); fl.connect(g); filt.push([fr, f]); osc('triangle', 320, 0.15).connect(g); base = 0.25; }
    else { const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = 3; osc('square', 400, 0.4).connect(bp); bp.connect(g); base = 0.1; }
    nodes.forEach((n) => n.start());
    let want = { gain: 0, pitch: 1 };
    const h = {
      kind,
      set(o = {}) { if (o.gain != null) want.gain = o.gain; if (o.pitch != null) want.pitch = o.pitch; },
      stop() { try { nodes.forEach((n) => n.stop()); g.disconnect(); } catch {} loops.delete(h); },
      tick() {
        const t = now();
        const p = Math.max(0.05, want.pitch * (0.55 + 0.45 * playFactor));
        oscs.forEach(([o, f]) => o.frequency.setTargetAtTime(f * p, t, 0.05));
        filt.forEach(([fr, f]) => fr.setTargetAtTime(f * p, t, 0.08));
        const gv = enabled && running ? Math.max(0, Math.min(1.2, want.gain)) * base : 0;
        g.gain.setTargetAtTime(gv, t, 0.06);
      },
    };
    loops.add(h);
    return h;
  }

  // loops are created lazily, once audio is unlocked by the Sound button and the recording is in memory
  function lazy(id, make, pend) {
    let real = null;
    need(id);
    return {
      set(v = {}) {
        Object.assign(pend, v);
        if (!real && enabled && ctx && book && files(id).every((f) => bufs.get(f) !== 'loading' && bufs.has(f))) real = make();
        if (real) real.set(pend);
      },
      stop() { real?.stop(); real = null; },
    };
  }
  const loop = (kind, o = {}) => lazy('loop:' + kind, () => makeLoop(kind), { gain: o.gain ?? 0, pitch: o.pitch ?? 1 });
  function engine(type = 'i4', o = {}) {
    type = String(type).toLowerCase();
    const pend = { rpm: o.rpm ?? 900, load: o.load ?? 0.3, gain: o.gain ?? 1 };
    engines.push(pend);
    return lazy('engine:' + type, () => (ready('engine:' + type) ? makeEngine(type) : makeLoop('rumble')), pend);
  }

  return {
    api: { play, loop, engine, get enabled() { return enabled; } },
    async setEnabled(b) {
      enabled = b;
      if (b) { if (!init()) return false; if (!offline) await ctx.resume().catch(() => {}); wanted.forEach(fetchAll); master.gain.setTargetAtTime(0.9, now(), 0.05); }
      else if (ctx) { master.gain.setTargetAtTime(0, now(), 0.05); setTimeout(() => { if (!enabled) ctx.suspend().catch(() => {}); }, 400); }   // no audio thread while sound is off
      return true;
    },
    // names and licences of the recordings this page uses, for the credit line
    credits() { if (!book?.credits) return []; const mine = new Set([...wanted].flatMap(files)); return book.credits.filter((c) => c.files.some((f) => mine.has(f))); },
    frame(playing, speed) { running = playing; playFactor = Math.max(0.1, Math.min(2, speed)); if (ctx) loops.forEach((l) => l.tick()); },
    hush(b) { if (ctx && enabled) master.gain.setTargetAtTime(b ? 0 : 0.9, now(), 0.05); },
    get enabled() { return enabled; },
    /** The rpm of the engine this page is about, or 0. One playing quietly (the car behind a turbo) is not it. */
    get mainRpm() { const e = engines.find((x) => x.gain >= 0.8); return e ? e.rpm : 0; },
    get engines() { return [...loops].filter((l) => l.state).map((l) => l.state); },
    /** true once every recording this page asked for is in memory (or gave up) */
    get loaded() { return !!book && [...wanted].every((id) => files(id).every((f) => bufs.has(f) && bufs.get(f) !== 'loading')); },
    ui: { play: (k, o) => { if (enabled && ctx) { const r = running; running = true; play(k, o); running = r; } } },
  };
}

/** Names the people who made the recordings this page plays (their licences ask for it). */
export function showCredits(snd, panel, tries = 6) {
  setTimeout(() => {
    const list = snd.credits();
    if (!list.length) { if (tries) showCredits(snd, panel, tries - 1); return; }
    let p = panel.querySelector('.ws-credit');
    if (!p) { p = document.createElement('p'); p.className = 'ws-credit'; panel.appendChild(p); }
    p.textContent = `Recordings: ${list.map((c) => `${c.title} by ${c.author} (${c.license})`).join('; ')}. From Wikimedia Commons, trimmed and looped.`;
  }, 700);
}
