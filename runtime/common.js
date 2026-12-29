// Shared by the 3D runtime (studio.js), the circuit runtime (circuit/circuit.js) and the diagram runtime (diagram/diagram.js).

export const post = (msg) => { try { parent !== window && parent.postMessage({ src: 'workshop', ...msg }, '*'); } catch {} };

export function showError(text) {
  post({ type: 'error', message: text });
  let el = document.getElementById('ws-error');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ws-error';
    document.body.appendChild(el);
  }
  el.innerHTML = '<b>This page hit an error</b><pre></pre><span>Use "Fix it" in Workshop to repair it.</span>';
  el.querySelector('pre').textContent = text;
}

let errorsInstalled = false;
export function installErrorHandlers() {
  if (errorsInstalled) return;
  errorsInstalled = true;
  addEventListener('error', (e) => showError(`${e.message}${e.lineno ? `  (line ${e.lineno}:${e.colno} in ${(e.filename || '').split('/').pop()})` : ''}`));
  addEventListener('unhandledrejection', (e) => showError(String(e.reason?.stack || e.reason)));
}

export const h = (tag, cls, html) => { const el = document.createElement(tag); if (cls) el.className = cls; if (html != null) el.innerHTML = html; return el; };
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const mod = (a, n) => ((a % n) + n) % n;

// ---------- theme: light (paper, like an engineering drawing) or dark (blueprint) ----------
export function initialTheme() {
  const q = new URLSearchParams(location.search).get('theme');
  if (q === 'light' || q === 'dark') return q;
  try { const s = localStorage.getItem('ws.theme'); if (s === 'light' || s === 'dark') return s; } catch {}
  return 'light';
}
export function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('ws.theme', t); } catch {}
}

/**
 * A range input with a soft stop at 50%: dragging slows to a stop at the middle mark and
 * pulling further releases it. `onChange(value 0..1)`.
 */
export function detentSlider(label, onChange, { detent = 0.5, window: win = 0.035, value = 0, title = '' } = {}) {
  const wrap = h('label', 'ws-cut', `<span>${esc(label)}</span><output>0%</output><div class="ws-cut-track"><input type="range" min="0" max="1" step="0.001"><i class="ws-cut-mark" title="50%"></i></div>`);
  if (title) wrap.title = title;
  const inp = wrap.querySelector('input'), out = wrap.querySelector('output');
  inp.value = value;
  const set = (v, fire = true) => {
    if (Math.abs(v - detent) < win) v = detent;
    inp.value = v;
    out.textContent = `${Math.round(v * 100)}%`;
    wrap.classList.toggle('at-mark', v === detent);
    wrap.classList.toggle('on', v > 0.001);
    if (fire) onChange(v);
  };
  inp.addEventListener('input', () => set(+inp.value));
  wrap.querySelector('.ws-cut-mark').style.left = `${detent * 100}%`;
  out.ondblclick = () => set(0);
  set(value, false);
  return { el: wrap, set, get value() { return +inp.value; } };
}
