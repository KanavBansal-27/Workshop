import { useState } from 'react';
import { ago, Item, Kind, kindIcon, KINDS, kindShort, plain, thumbUrl } from '../lib/api';
import { JobState, keyOf, Route } from '../App';

export default function Library({ items, base, go, jobs }: { items: Item[]; base: string; go: (r: Route) => void; jobs: Record<string, JobState> }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | Kind>('all');
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = items.filter((it) => {
    if (filter !== 'all' && it.kind !== filter) return false;
    const hay = `${plain(it.title)} ${it.prompt || ''} ${it.subject || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  return (
    <div className="library">
      <div className="lib-head">
        <h1>Library</h1>
        <div className="seg">
          {(['all', ...KINDS] as const).map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{{ all: 'All', model: '3D models', diagram: 'Ideas', circuit: 'Circuits', project: 'Apps' }[f]}</button>
          ))}
        </div>
        <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything you built" />
      </div>
      {shown.length === 0 && <p className="muted">{items.length ? 'Nothing matches.' : 'Nothing built yet.'}</p>}
      <div className="grid">
        {shown.map((it) => {
          const j = jobs[keyOf(it.kind, it.slug)];
          const state = j?.running && j.mode !== 'ask' ? 'building' : it.status || 'ready';
          return (
            <button key={keyOf(it.kind, it.slug)} className="card" onClick={() => go({ view: 'item', kind: it.kind, slug: it.slug })}>
              <div className="card-thumb">
                {it.hasThumb ? <img src={thumbUrl(base, it)} alt="" loading="lazy" /> : <div className="thumb-empty">{kindIcon(it.kind)}</div>}
                <span className={`badge glass glass-sm ${it.kind}`}>{kindShort(it.kind)}</span>
              </div>
              <div className="card-body">
                <div className="card-title">{plain(it.title)}</div>
                <div className="card-meta"><span className={`dot ${state}`} /> {state === 'error' ? 'needs a fix' : state} · {ago(it.updated || it.created)}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
