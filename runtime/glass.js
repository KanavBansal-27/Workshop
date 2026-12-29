// Real glass: bends the picture behind an element at its rounded edges, the way a thick pane does.
// Each element size gets a displacement map, used as an SVG filter inside backdrop-filter (Chromium / WebView2 only).
// Elsewhere --lens stays unset and the CSS falls back to plain frosted glass. Used by the app and by the 3D and circuit pages.
const NS = 'http://www.w3.org/2000/svg';
const made = new Map();
let defs = null;

function lens(w, h, r) {
  const key = `${w}x${h}x${r}`;
  if (made.has(key)) return made.get(key);
  if (!defs) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;pointer-events:none';
    defs = svg.appendChild(document.createElementNS(NS, 'defs'));
    document.body.append(svg);
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), img = g.createImageData(w, h), px = img.data;
  const rad = Math.min(r, w / 2, h / 2), edge = Math.min(22, h * 0.42);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const dx = x + 0.5 - w / 2, dy = y + 0.5 - h / 2;
    const qx = Math.abs(dx) - (w / 2 - rad), qy = Math.abs(dy) - (h / 2 - rad);
    let nx = 0, ny = 0, d;                                    // d: distance in from the edge, n: outward normal
    if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); d = rad - l; nx = qx / l; ny = qy / l; }
    else if (qx > qy) { d = rad - qx; nx = 1; } else { d = rad - qy; ny = 1; }
    const t = Math.min(1, Math.max(0, 1 - d / edge)), m = 1 - Math.sqrt(1 - t * t);
    px[i] = 127.5 - 127 * m * nx * Math.sign(dx); px[i + 1] = 127.5 - 127 * m * ny * Math.sign(dy); px[i + 2] = 128; px[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const id = `glass-lens-${made.size}`, f = document.createElementNS(NS, 'filter');
  const set = (e, a) => { for (const k in a) e.setAttribute(k, a[k]); return e; };
  set(f, { id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  f.append(
    set(document.createElementNS(NS, 'feImage'), { href: c.toDataURL(), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' }),
    set(document.createElementNS(NS, 'feDisplacementMap'), { in: 'SourceGraphic', in2: 'map', scale: Math.round(edge * 3.4), xChannelSelector: 'R', yChannelSelector: 'G' }),
  );
  defs.append(f);
  made.set(key, id);
  return id;
}

/** Gives every element matching `selector`, now or later, a lens that follows its size. */
export function realGlass(selector) {
  if (!/Chrome\//.test(navigator.userAgent) || !window.ResizeObserver) return;
  const timers = new WeakMap();
  const fit = (el) => {
    const w = el.offsetWidth, h = el.offsetHeight;
    if (w < 8 || h < 8 || w * h > 1.5e6) { el.style.removeProperty('--lens'); return; }
    el.style.setProperty('--lens', `url(#${lens(w, h, Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0))})`);
  };
  // while a window is being dragged to a new size, wait for it to settle instead of making a map per pixel
  const ro = new ResizeObserver((es) => es.forEach(({ target: el }) => {
    clearTimeout(timers.get(el));
    if (!el.style.getPropertyValue('--lens')) fit(el); else timers.set(el, setTimeout(() => fit(el), 120));
  }));
  const add = (n) => { if (n.nodeType !== 1) return; if (n.matches(selector)) ro.observe(n); if (n.firstElementChild) n.querySelectorAll(selector).forEach((e) => ro.observe(e)); };
  const drop = (n) => { if (n.nodeType !== 1) return; if (n.matches(selector)) ro.unobserve(n); if (n.firstElementChild) n.querySelectorAll(selector).forEach((e) => ro.unobserve(e)); };
  add(document.body);
  new MutationObserver((ms) => { for (const m of ms) { m.removedNodes.forEach(drop); m.addedNodes.forEach(add); } }).observe(document.body, { childList: true, subtree: true });
}
