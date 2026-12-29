// Narration. Inside Workshop the app makes the audio with Gemini's natural voice (and caches it in the
// item folder); opened in a plain browser, or offline, it falls back to the best voice Windows has.
// One narrator per page: the stages of a tour are recorded in one take, and once a voice has spoken here no other one
// takes over halfway. If the natural voice cannot say something, the page says so instead.

export function makeVoice(post, note = () => {}) {
  const inApp = (() => { try { return parent !== window; } catch { return false; } })();
  const pending = new Map();
  let reqId = 0, token = 0, audio = null, speaking = false, ended = null;
  addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.cmd === 'audio' && pending.has(m.id)) { const r = pending.get(m.id); pending.delete(m.id); r(m); }
  });
  const clean = (t) => String(t || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  function viaApp(msg, wait) {
    return new Promise((res) => {
      if (!inApp) return res(null);
      const id = ++reqId;
      pending.set(id, res);
      post({ ...msg, id });
      setTimeout(() => { if (pending.has(id)) { pending.delete(id); res(null); } }, wait);
    });
  }
  let who = '';                    // 'natural' or 'computer': whoever spoke first on this page
  let set = null;                  // the tour: { texts, urls: Promise<string[] | null>, failed }
  function tour(texts) {
    texts = texts.map(clean);
    if (!set || set.failed || texts.join('|') !== set.texts.join('|')) {
      const mine = set = { texts, failed: false };
      mine.urls = viaApp({ type: 'tour', texts }, 100000).then((r) => { mine.failed = !r?.urls; return r?.urls || null; });
    }
    return set;
  }
  /** The audio for a text, or null when the natural voice cannot say it. */
  async function find(text) {
    const i = set ? set.texts.indexOf(text) : -1;
    if (i >= 0) { const u = await set.urls; return u ? u[i] : null; }
    return who === 'computer' ? null : (await viaApp({ type: 'speak', text }, 20000))?.url || null;
  }
  let chosen = null;
  function bestVoice() {
    if (chosen) return chosen;
    const vs = (speechSynthesis.getVoices?.() || []).filter((v) => /^en/i.test(v.lang));
    const score = (v) => (/natural/i.test(v.name) ? 50 : 0) + (/online|neural/i.test(v.name) ? 30 : 0) + (/aria|jenny|guy|sonia|ava|andrew|emma|libby|ryan/i.test(v.name) ? 10 : 0) + (/en-(us|gb)/i.test(v.lang) ? 3 : 0) - (/zira|david|mark/i.test(v.name) ? 5 : 0);
    chosen = vs.sort((a, b) => score(b) - score(a))[0] || null;
    return chosen;
  }
  try { speechSynthesis.onvoiceschanged = () => { if (who !== 'computer') chosen = null; }; } catch {}
  const finish = (my) => { if (my !== token) return; speaking = false; const f = ended; ended = null; f?.(); };
  function system(text, my) {
    if (who === 'natural') { note('The narrator has used up its free turns for now. The text is on the screen.'); setTimeout(() => finish(my), 2500); return; }
    who = 'computer';
    try {
      const u = new SpeechSynthesisUtterance(text);
      const v = bestVoice(); if (v) u.voice = v;
      u.rate = 0.96; u.pitch = 1;
      u.onend = u.onerror = () => finish(my);
      speechSynthesis.speak(u);
    } catch { finish(my); }
  }
  return {
    /** Speaks text; onEnd runs when it finishes (not when it is interrupted). */
    async say(text, { onStart, onEnd } = {}) {
      this.stop();
      const my = ++token;
      text = clean(text);
      if (!text) return;
      speaking = true; ended = onEnd || null;
      const url = await find(text);
      if (my !== token) return;
      onStart?.();
      if (url) {
        audio = new Audio(url);
        audio.onended = () => finish(my);
        audio.onerror = () => { if (my === token) system(text, my); };
        audio.play().then(() => { who = 'natural'; }, () => { if (my === token) system(text, my); });
      } else system(text, my);
    },
    stop() { token++; speaking = false; ended = null; try { audio?.pause(); } catch {} audio = null; try { speechSynthesis.cancel(); } catch {} },
    /** Have the whole tour recorded, in one take. Ask early: it takes a while the first time, then it is kept.
     *  `fresh`: the user starts a tour, so the natural voice may take over from the computer's. */
    tour(texts, fresh = false) { const t = tour(texts); if (fresh) t.urls.then((u) => { who = u ? 'natural' : 'computer'; }); },
    get speaking() { return speaking; },
  };
}
