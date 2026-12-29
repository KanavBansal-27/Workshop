import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

interface Part { name: string; point: [number, number]; info?: string }
interface View { key: 'outside' | 'cutaway'; file: string; w?: number; h?: number; parts: Part[]; source?: { title?: string; page?: string; author?: string; license?: string } }
interface Real { subject: string; at?: string; views: View[] }

/** Real photographs of the machine (Wikimedia Commons), with Gemini-labelled parts and a "cut open" slider
 *  that wipes from the outside photo to the cutaway photo. */
export default function RealView({ base, version, naming, speak, onAsk, onRefind, busy }: { base: string; version: number; naming?: boolean; speak: (t: string) => void; onAsk: (part: string) => void; onRefind: () => void; busy: boolean }) {
  const [real, setReal] = useState<Real | null>(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState<'outside' | 'cutaway'>('outside');
  const [sel, setSel] = useState<Part | null>(null);
  const [cut, setCut] = useState(0);
  const [labels, setLabels] = useState(true);
  const v = useRef(Date.now());   // new photos may have the same file names

  useEffect(() => {
    v.current = Date.now();
    setErr('');
    fetch(`${base}/real/real.json?v=${v.current}`, { cache: 'no-store' }).then((r) => r.json()).then((j: Real) => {
      setReal(j);
      if (!j.views.some((x) => x.key === 'outside')) setView('cutaway');
    }).catch((e) => setErr(String(e)));
  }, [base, version]);

  if (err) return <div className="placeholder"><p className="muted">Could not load the photos: {err}</p></div>;
  if (!real) return <div className="placeholder"><div className="gear-spin" /></div>;

  const outside = real.views.find((x) => x.key === 'outside');
  const cutaway = real.views.find((x) => x.key === 'cutaway');
  const both = !!(outside && cutaway);
  // with both photos the slider wipes between them; past halfway the cutaway's parts are the ones labelled
  const shown = both ? (cut >= 0.5 ? cutaway! : outside!) : view === 'cutaway' ? cutaway || outside! : outside || cutaway!;
  const img = (x: View) => `${base}/real/${x.file}?v=${encodeURIComponent(real.at || v.current)}`;
  const setCutSnap = (n: number) => setCut(Math.abs(n - 0.5) < 0.035 ? 0.5 : n);

  return (
    <div className="real">
      <div className="real-head">
        <div className="ws-kicker">Real photos · {real.subject}</div>
        <h1>The real <em>{real.subject}</em></h1>
        <p className="muted">{both ? 'Drag "Cut open" to slice into the real thing. Click a number to see what that part does.' : 'Click a number to see what that part does.'}</p>
      </div>

      <div className="real-stage">
        <div className="real-frame">
          {both ? (
            <>
              <img src={img(outside!)} alt={`${real.subject} from outside`} />
              <img className="real-over" src={img(cutaway!)} alt={`${real.subject} cut open`} style={{ clipPath: `inset(0 ${100 - cut * 100}% 0 0)` }} />
              {cut > 0 && cut < 1 && <i className="real-blade" style={{ left: `${cut * 100}%` }} />}
            </>
          ) : (
            <img src={img(shown)} alt={real.subject} />
          )}
          {labels && shown.parts.map((p, i) => {
            const [y, x] = p.point;
            if (both && ((shown === cutaway && x / 10 > cut * 100) || (shown === outside && x / 10 < cut * 100))) return null;
            return (
              <button key={`${shown.key}${i}`} className={`real-dot ${sel === p ? 'on' : ''}`} style={{ left: `${x / 10}%`, top: `${y / 10}%` }} onClick={() => setSel(sel === p ? null : p)} title={p.name}>
                <b className="glass glass-sm">{i + 1}</b><span className={`glass glass-sm ${x > 700 ? 'flip' : ''}`}>{p.name}</span>
              </button>
            );
          })}
        </div>

        <aside className="real-side">
          {sel ? (
            <div className="real-card">
              <div className="ws-sec"><span>Part</span><button className="x" onClick={() => setSel(null)}>×</button></div>
              <h3>{sel.name}</h3>
              <p>{sel.info}</p>
              <div className="row-btns">
                <button onClick={() => speak(`${sel.name}. ${sel.info || ''}`)}>Explain aloud</button>
                <button onClick={() => onAsk(sel.name)}>Ask</button>
              </div>
            </div>
          ) : (
            <p className="muted small">Pick a part on the photo or in the list.</p>
          )}
          <div className="ws-sec">Parts in this photo</div>
          {!shown.parts.length && <p className="muted small">{naming || busy ? 'Naming the parts…' : 'Gemini was too busy to name the parts. Press “Find other photos” to try again.'}</p>}
          <ol className="real-list">
            {shown.parts.map((p, i) => <li key={i}><button className={sel === p ? 'on' : ''} onClick={() => setSel(p)}><b>{i + 1}</b>{p.name}</button></li>)}
          </ol>
        </aside>
      </div>

      <div className="real-bar">
        {both ? (
          <label className="real-cut">
            <span>Cut open</span>
            <output>{Math.round(cut * 100)}%</output>
            <span className={`real-track ${cut === 0.5 ? 'at-mark' : ''}`}>
              <input type="range" min={0} max={1} step={0.005} value={cut} onChange={(e) => setCutSnap(+e.target.value)} />
              <i className="real-mark" />
            </span>
          </label>
        ) : (
          <div className="seg">
            {real.views.map((x) => <button key={x.key} className={view === x.key ? 'on' : ''} onClick={() => { setView(x.key); setSel(null); }}>{x.key === 'outside' ? 'Outside' : 'Cut open'}</button>)}
          </div>
        )}
        <button className={labels ? 'on' : ''} onClick={() => setLabels((l) => !l)}>Labels</button>
        <span className="grow" />
        <span className="real-credit small muted">
          {real.views.map((x) => x.source && (
            <a key={x.key} href="#" onClick={(e) => { e.preventDefault(); if (x.source?.page) api.open({ url: x.source.page }).catch(() => {}); }}>
              {x.key === 'outside' ? 'Photo' : 'Cutaway'}: {x.source.author || 'unknown'}{x.source.license ? `, ${x.source.license}` : ''}
            </a>
          ))}
          {' · Wikimedia Commons'}
        </span>
        <button onClick={onRefind} disabled={busy} title="Search for different photos">Find other photos</button>
      </div>
    </div>
  );
}
