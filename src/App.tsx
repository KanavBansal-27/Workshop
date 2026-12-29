import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, applyAppTheme, Boot, Item, JobEvent, Kind, KINDS, Mode, ReqKind, Theme } from './lib/api';
import Sidebar from './components/Sidebar';
import Create from './components/Create';
import Viewer from './components/Viewer';
import Library from './components/Library';
import Settings from './components/Settings';

export type CreateTab = Kind;
export type Route =
  | { view: 'create'; kind: CreateTab }
  | { view: 'item'; kind: Kind; slug: string }
  | { view: 'pending'; id: string }
  | { view: 'library' }
  | { view: 'settings' };

export interface JobState {
  id: string;
  mode: Mode;
  kind: ReqKind;
  slug: string | null;
  prompt: string;
  running: boolean;
  started: number;
  events: JobEvent[];
  answer: string;      // streamed text for "ask"
  chars: number;       // characters written so far by a build
  title?: string;      // from the planner
  brief?: string;
  question?: string;
  result?: JobEvent;   // the final done/error event
}

export const keyOf = (kind: string, slug: string) => `${kind}:${slug}`;
export type StartReq = { kind: ReqKind; mode: Mode; slug?: string; prompt: string; level?: string };

export default function App() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [route, setRoute] = useState<Route>({ view: 'create', kind: 'model' });
  const [items, setItems] = useState<Item[]>([]);
  const [jobs, setJobs] = useState<Record<string, JobState>>({});
  const [engine, setEngine] = useState<{ ok: boolean; hasKey: boolean; message: string } | null>(null);
  const [theme, setThemeState] = useState<Theme>(() => (localStorage.getItem('ws.theme') === 'dark' ? 'dark' : 'light'));
  const routeRef = useRef(route);
  routeRef.current = route;

  const refresh = useCallback(async () => {
    const all = await Promise.all(KINDS.map((k) => api.list(k)));
    setItems(all.flat().sort((a, b) => (b.updated || b.created || '').localeCompare(a.updated || a.created || '')));
  }, []);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    applyAppTheme(t);
    api.setSetting('theme', t).catch(() => {});
  }, []);
  useEffect(() => { applyAppTheme(theme); }, []);

  useEffect(() => {
    api.bootstrap().then((b) => {
      setBoot(b);
      if (b.settings?.theme === 'light' || b.settings?.theme === 'dark') { setThemeState(b.settings.theme); applyAppTheme(b.settings.theme); }
      if (!b.hasKey) setEngine({ ok: false, hasKey: false, message: 'Add your free Gemini API key to start building.' });
    });
    refresh();
    const un = api.onJob((e) => {
      setJobs((all) => {
        const cur = all[e.id];
        if (!cur) {
          if (e.type !== 'start') return all;
          return { ...all, [e.id]: { id: e.id, mode: e.mode, kind: e.kind, slug: e.slug, prompt: '', running: true, started: Date.now(), events: [e], answer: '', chars: 0 } };
        }
        const next: JobState = { ...cur, kind: e.kind || cur.kind, slug: e.slug ?? cur.slug };
        if (e.type === 'delta') { next.answer = cur.answer + (e.text || ''); return { ...all, [e.id]: next }; }
        if (e.type === 'progress') { next.chars = e.chars || 0; return { ...all, [e.id]: next }; }
        if (e.type === 'planned') { next.title = e.title; next.brief = e.brief; }
        next.events = [...cur.events, e];
        if (e.type === 'done' || e.type === 'error') { next.running = false; next.result = e; }
        return { ...all, [e.id]: next };
      });
      if (['done', 'error', 'planned'].includes(e.type)) refresh();
      // a new request that has just been understood: open its page
      if (e.type === 'planned' && e.slug) {
        const r = routeRef.current;
        if (r.view === 'pending' && r.id === e.id) setRoute({ view: 'item', kind: e.kind as Kind, slug: e.slug });
      }
    });
    return () => { un.then((f) => f()); };
  }, [refresh]);

  /** Start a job. A "new" job has no item yet: the planner names it first. */
  const startJob = useCallback(async (req: StartReq) => {
    const info = await api.start(req);
    setJobs((all) => ({
      ...all,
      [info.id]: {
        ...(all[info.id] || { events: [], answer: '', chars: 0, started: Date.now() }),
        id: info.id, mode: info.mode, kind: info.kind, slug: info.slug, prompt: req.prompt,
        running: !all[info.id]?.result,   // it may already have ended before this answer came back
        question: req.mode === 'ask' ? req.prompt : undefined,
      } as JobState,
    }));
    if (req.mode !== 'ask') refresh();
    return info;
  }, [refresh]);

  /** The latest job of every item, keyed kind:slug (what the sidebar, library and viewer show). */
  const byItem = useMemo(() => {
    const m: Record<string, JobState> = {};
    for (const j of Object.values(jobs)) {
      if (!j.slug || j.kind === 'auto') continue;
      const k = keyOf(j.kind, j.slug);
      if (!m[k] || m[k].started < j.started || (j.running && !m[k].running)) m[k] = j;
    }
    return m;
  }, [jobs]);
  const pending = useMemo(() => Object.values(jobs).filter((j) => j.running && !j.slug), [jobs]);

  if (!boot) return <div className="splash"><div className="logo-mark" /></div>;

  const current = route.view === 'item' ? items.find((i) => i.kind === route.kind && i.slug === route.slug) : undefined;
  const noKey = engine && !engine.hasKey;

  return (
    <div className="shell">
      <Sidebar route={route} go={setRoute} items={items} jobs={byItem} pending={pending} theme={theme} setTheme={setTheme} />
      <main className="main">
        {noKey && route.view !== 'settings' && (
          <div className="banner warn">
            <b>One step left.</b> Workshop uses Google's free Gemini AI. Paste your free API key in Settings to start building.
            <button className="link" onClick={() => setRoute({ view: 'settings' })}>Open Settings</button>
          </div>
        )}
        {route.view === 'create' && (
          <Create tab={route.kind} go={setRoute} start={startJob} items={items} base={boot.base} setTab={(kind) => setRoute({ view: 'create', kind })} />
        )}
        {route.view === 'pending' && <Pending job={jobs[route.id]} go={setRoute} />}
        {route.view === 'item' && (
          <Viewer key={keyOf(route.kind, route.slug)} base={boot.base} kind={route.kind} slug={route.slug} item={current} theme={theme}
            job={byItem[keyOf(route.kind, route.slug)]} start={startJob} refresh={refresh} go={setRoute} />
        )}
        {route.view === 'library' && <Library items={items} base={boot.base} go={setRoute} jobs={byItem} />}
        {route.view === 'settings' && (
          <Settings boot={boot} onSettings={(settings) => setBoot((b) => b && { ...b, settings })} status={engine} setStatus={setEngine} theme={theme} setTheme={setTheme}
            onKey={(has) => setEngine((e) => ({ ok: has && !!e?.ok, hasKey: has, message: e?.message || '' }))} />
        )}
      </main>
    </div>
  );
}

/** Between pressing Build and the planner naming the item. */
function Pending({ job, go }: { job?: JobState; go: (r: Route) => void }) {
  if (!job) return <div className="placeholder"><p className="muted">Starting…</p></div>;
  const err = job.result?.type === 'error' ? job.result.text : '';
  return (
    <div className="placeholder">
      {err ? <div className="ph-icon fail">!</div> : <div className="gear-spin" />}
      <h3>{err ? 'That did not work' : 'Understanding your request'}</h3>
      <p className="lede-q">“{job.prompt}”</p>
      <p className="muted">{err || 'Working out what you want to see, which kind of build fits, and writing a full plan for it.'}</p>
      {err && <button className="primary" onClick={() => go({ view: 'create', kind: 'model' })}>Back</button>}
    </div>
  );
}
