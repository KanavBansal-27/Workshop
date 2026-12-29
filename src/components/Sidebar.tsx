import { Item, kindShort, plain, Theme } from '../lib/api';
import { JobState, keyOf, Route } from '../App';

interface Props {
  route: Route;
  go: (r: Route) => void;
  items: Item[];
  jobs: Record<string, JobState>;
  pending: JobState[];
  theme: Theme;
  setTheme: (t: Theme) => void;
}

export default function Sidebar({ route, go, items, jobs, pending, theme, setTheme }: Props) {
  const is = (v: string, kind?: string) => route.view === v && (!kind || (route as any).kind === kind);
  const recent = items.slice(0, 14);
  return (
    <aside className="side">
      <div className="brand">
        <div className="logo-mark" />
        <div>
          <div className="brand-name">Workshop</div>
          <div className="brand-sub">see how anything works</div>
        </div>
      </div>
      <nav className="nav">
        <button className={is('create', 'model') ? 'on' : ''} onClick={() => go({ view: 'create', kind: 'model' })}>
          <span className="ico">◎</span> Explain a machine
        </button>
        <button className={is('create', 'diagram') ? 'on' : ''} onClick={() => go({ view: 'create', kind: 'diagram' })}>
          <span className="ico">⇄</span> Explain an idea
        </button>
        <button className={is('create', 'circuit') ? 'on' : ''} onClick={() => go({ view: 'create', kind: 'circuit' })}>
          <span className="ico">⏚</span> Circuits
        </button>
        <button className={is('create', 'project') ? 'on' : ''} onClick={() => go({ view: 'create', kind: 'project' })}>
          <span className="ico">⌘</span> Build an app
        </button>
        <button className={is('library') ? 'on' : ''} onClick={() => go({ view: 'library' })}>
          <span className="ico">▦</span> Library <em>{items.length}</em>
        </button>
        <button className={is('settings') ? 'on' : ''} onClick={() => go({ view: 'settings' })}>
          <span className="ico">⚙</span> Settings
        </button>
      </nav>
      <div className="side-sec">Recent</div>
      <div className="recent">
        {pending.map((j) => (
          <button key={j.id} className={`recent-item ${route.view === 'pending' && route.id === j.id ? 'on' : ''}`} onClick={() => go({ view: 'pending', id: j.id })}>
            <span className="dot building" />
            <span className="recent-title">{j.prompt}</span>
            <span className="recent-kind">planning</span>
          </button>
        ))}
        {recent.length === 0 && !pending.length && <div className="muted small pad">Nothing yet. Ask for a machine above.</div>}
        {recent.map((it) => {
          const j = jobs[keyOf(it.kind, it.slug)];
          const active = route.view === 'item' && route.slug === it.slug && route.kind === it.kind;
          const state = j?.running && j.mode !== 'ask' ? 'building' : it.status || 'ready';
          return (
            <button key={keyOf(it.kind, it.slug)} className={`recent-item ${active ? 'on' : ''}`} onClick={() => go({ view: 'item', kind: it.kind, slug: it.slug })}>
              <span className={`dot ${state}`} />
              <span className="recent-title">{plain(it.title)}</span>
              <span className="recent-kind">{kindShort(it.kind)}</span>
            </button>
          );
        })}
      </div>
      <div className="theme-switch" role="group" aria-label="Colour theme">
        <button className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')} title="Light">
          <svg viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg> Light
        </button>
        <button className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')} title="Dark">
          <svg viewBox="0 0 24 24" width="15" height="15"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg> Dark
        </button>
      </div>
    </aside>
  );
}
