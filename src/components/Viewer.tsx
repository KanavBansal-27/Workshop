import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ago, Item, itemUrl, JobEvent, Kind, kindLabel, micEvent, Mode, pageUrl, plain, Theme } from '../lib/api';
import { JobState, Route, StartReq } from '../App';
import { Md } from '../lib/md';
import Mic from './Mic';
import RealView from './RealView';

interface Props {
  base: string;
  kind: Kind;
  slug: string;
  item?: Item;
  job?: JobState;
  theme: Theme;
  start: (req: StartReq) => Promise<unknown>;
  refresh: () => Promise<void>;
  go: (r: Route) => void;
}

type Tab = 'log' | 'change' | 'ask';

const CHANGES: Record<Kind, string[]> = {
  model: ['Make it simpler', 'Add more detail and parts', 'Show more of the inside', 'Add a control slider', 'Make the sounds more realistic', 'Add two more quiz questions', 'Make the motion slower and clearer'],
  diagram: ['Make it simpler', 'Use a bigger example', 'Add another control', 'Show a case where it goes wrong', 'Add a graph of the result', 'Add another challenge', 'Explain each stage in more detail'],
  circuit: ['Add a switch to turn it on and off', 'Make it blink faster', 'Add a second LED', 'Explain each stage in more detail', 'Add a potentiometer to adjust it', 'Add two more quiz questions'],
  project: ['Make it look more polished', 'Add a dark mode toggle', 'Make it work well on a small window', 'Add keyboard shortcuts', 'Save everything between visits'],
};

/** Speaks text with the app's narration voice (Gemini), or with the system voice when Gemini cannot. Whichever spoke first
 *  on this page keeps speaking: the voice never changes from one text to the next. */
function useSpeaker(kind: Kind, slug: string, busy: () => void) {
  const who = useRef<'' | 'gemini' | 'system'>('');
  const audio = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const turn = useRef(0);   // only the newest request may speak: a slow one must not start over a later one
  const stop = () => { turn.current++; audio.current?.pause(); audio.current = null; speechSynthesis.cancel(); setState('idle'); };
  useEffect(() => stop, []);
  async function say(text: string, base: string) {
    stop();
    const my = turn.current;
    const clean = text.replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 3000);
    setState('loading');
    try {
      if (who.current === 'system') throw 0;
      const url = await api.speak(kind, slug, clean);
      if (my !== turn.current) return;
      const a = new Audio(base + url);
      audio.current = a;
      a.onended = () => setState('idle');
      await a.play();
      who.current = 'gemini';
      setState('playing');
    } catch {
      if (my !== turn.current) return;
      if (who.current === 'gemini') { setState('idle'); busy(); return; }
      who.current = 'system';
      const u = new SpeechSynthesisUtterance(clean);
      u.rate = 0.96;
      u.onend = () => setState('idle');
      speechSynthesis.speak(u);
      setState('playing');
    }
  }
  return { say, stop, state };
}

export default function Viewer({ base, kind, slug, item, job, theme, start, refresh, go }: Props) {
  const isModel = kind === 'model';
  const running = !!job?.running;
  const buildRunning = running && job?.mode !== 'ask' && job?.mode !== 'real';
  const realRunning = running && job?.mode === 'real';
  const [tab, setTab] = useState<Tab>(buildRunning ? 'log' : kind === 'project' ? 'change' : 'ask');
  const [frameKey, setFrameKey] = useState(0);
  const [runtimeError, setRuntimeError] = useState('');
  const [change, setChange] = useState('');
  const [question, setQuestion] = useState('');
  const [err, setErr] = useState('');
  const [now, setNow] = useState(Date.now());
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem('ws.side') === '1');
  const [real, setReal] = useState(false);
  const [realVersion, setRealVersion] = useState(0);
  const toggleSide = () => setSideOpen((o) => { localStorage.setItem('ws.side', o ? '0' : '1'); return !o; });
  const frame = useRef<HTMLIFrameElement>(null);
  const autoFixes = useRef(0);
  const justBuilt = useRef(false);
  const lastJob = useRef<string | undefined>(job?.id);
  const speaker = useSpeaker(kind, slug, () => setErr('The narrator has used up its free turns for now. Try again in a few minutes.'));
  const url = pageUrl(base, { kind, slug });

  // reload the page when a build finishes; remember that it is fresh (thumbnail, auto-fix)
  useEffect(() => {
    if (job && !job.running && job.result && job.mode !== 'ask' && job.mode !== 'real' && lastJob.current !== job.id + ':done') {
      lastJob.current = job.id + ':done';
      justBuilt.current = true;
      setRuntimeError('');
      setFrameKey((k) => k + 1);
    }
    if (job?.mode === 'real' && !job.running && job.result?.type === 'done' && lastJob.current !== job.id + ':real') {
      lastJob.current = job.id + ':real';
      setRealVersion((v) => v + 1);
      setReal(true);
    }
  }, [job]);
  // the photos are shown as soon as they are downloaded; the part names appear when Gemini has them
  const photosIn = realRunning && !!job?.events.some((e) => e.photos);
  useEffect(() => { if (photosIn) { setRealVersion((v) => v + 1); setReal(true); refresh(); } }, [photosIn]);

  // nothing talks or hums while the user dictates
  useEffect(() => {
    const quiet = (e: Event) => {
      const on = !!(e as CustomEvent).detail;
      if (on) speaker.stop();
      frame.current?.contentWindow?.postMessage({ cmd: 'hush', on }, '*');
    };
    addEventListener(micEvent, quiet);
    return () => removeEventListener(micEvent, quiet);
  }, []);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  // the page follows the app's light / dark theme
  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ cmd: 'theme', theme }, '*');
  }, [theme]);

  // messages from the page (runtime/studio.js, runtime/diagram/diagram.js, runtime/circuit/circuit.js)
  useEffect(() => {
    function reply(m: object) { frame.current?.contentWindow?.postMessage(m, '*'); }
    function onMsg(e: MessageEvent) {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data || {};
      if (m.src !== 'workshop') return;
      if (m.type === 'error') setRuntimeError(String(m.message || 'Unknown error'));
      if (m.type === 'ready') { setRuntimeError(''); reply({ cmd: 'theme', theme }); }
      if (m.type === 'thumb' && m.data && (justBuilt.current || !item?.hasThumb)) {
        justBuilt.current = false;
        api.saveThumb(kind, slug, m.data).then(refresh).catch(() => {});
      }
      if (m.type === 'ask' && m.part) {
        setSideOpen(true);
        setTab('ask');
        ask(`Explain the ${m.part} in more detail: what it does, how it works, and why it is built that way.`);
      }
      if (m.type === 'speak' && typeof m.text === 'string') {
        api.speak(kind, slug, m.text.slice(0, 3000))
          .then((u) => reply({ cmd: 'audio', id: m.id, url: u }))
          .catch((er) => reply({ cmd: 'audio', id: m.id, error: String(er) }));
      }
      if (m.type === 'tour' && Array.isArray(m.texts)) {
        api.speakSet(kind, slug, m.texts.slice(0, 16).map((t: unknown) => String(t).slice(0, 1500)))
          .then((urls) => reply({ cmd: 'audio', id: m.id, urls }))
          .catch((er) => reply({ cmd: 'audio', id: m.id, error: String(er) }));
      }
    }
    addEventListener('message', onMsg);
    return () => removeEventListener('message', onMsg);
  });

  // a freshly built page that crashes gets one automatic repair
  useEffect(() => {
    if (!runtimeError || running || kind === 'project') return;
    const last = job?.result;
    if (last?.type === 'done' && job?.mode !== 'ask' && job?.mode !== 'real' && autoFixes.current < 1) {
      autoFixes.current++;
      run('fix', runtimeError);
    }
  }, [runtimeError]);

  async function run(mode: Mode, prompt: string) {
    setErr('');
    try {
      await start({ kind, mode, slug, prompt });
      if (mode !== 'ask' && mode !== 'real') { setTab('log'); setSideOpen(true); }
    } catch (e: any) {
      setErr(String(e));
    }
  }
  function ask(q = question) {
    if (!q.trim() || running) return;
    setQuestion('');
    run('ask', q.trim());
  }
  async function remove() {
    if (!confirm(`Move "${plain(item?.title || slug)}" to the trash folder?`)) return;
    await api.remove(kind, slug);
    await refresh();
    go({ view: 'library' });
  }
  function openReal() {
    if (item?.hasReal) setReal((r) => !r);
    else if (!running) run('real', '');
  }

  const status = buildRunning ? 'building' : item?.status || 'ready';
  const firstBuild = buildRunning && (job?.mode === 'new' || job?.mode === 'retry');
  const showFrame = !!item?.hasEntry && status !== 'failed' && !firstBuild;
  const elapsed = job ? Math.max(0, Math.round((now - job.started) / 1000)) : 0;
  const problems = (!running && item?.problems) || '';
  const src = `${url}?theme=${theme}&v=${frameKey}`;

  return (
    <div className="viewer">
      <header className="v-head">
        <div className="v-title">
          <span className={`badge ${kind}`}>{kindLabel(kind)}</span>
          <h2>{plain(item?.title || slug)}</h2>
          <span className={`status ${status}`}>{status === 'building' ? 'building…' : status === 'error' ? 'needs a fix' : status}</span>
        </div>
        <div className="v-actions">
          {isModel && (
            <button className={real ? 'on' : ''} onClick={openReal} disabled={(realRunning && !photosIn) || (!item?.hasReal && running) || !showFrame}
              title={item?.hasReal ? 'Switch between the 3D model and real photos of the parts' : 'Find real photos of this machine and label its parts'}>
              {realRunning && !photosIn ? 'Finding photos…' : real ? '3D model' : 'Real photos'}
            </button>
          )}
          <button onClick={() => setFrameKey((k) => k + 1)} title="Reload the page">Reload</button>
          <button className={sideOpen ? 'on' : ''} onClick={toggleSide} title="Change it, ask about it, see the build log">{sideOpen ? 'Hide panel' : 'Change · Ask'}</button>
          <button onClick={() => api.open({ url })} title="Open in your web browser">Browser</button>
          <button onClick={() => api.open({ kind, slug })} title="Show the files">Files</button>
          <button className="danger" onClick={remove} disabled={running}>Delete</button>
        </div>
      </header>

      <div className={`v-body ${sideOpen ? '' : 'wide'}`}>
        <section className="v-stage">
          {(runtimeError || problems) && !buildRunning && !real && (
            <div className="banner error floating glass">
              <div><b>{runtimeError ? 'The page hit an error.' : 'The checker found problems.'}</b> <span className="mono small">{(runtimeError || problems).slice(0, 300)}</span></div>
              <button className="primary sm" onClick={() => run('fix', runtimeError || problems)}>Fix it</button>
            </div>
          )}
          {realRunning && <div className="banner floating info glass"><i className="pulse" /> {[...(job?.events || [])].reverse().find((e) => e.type === 'log')?.text || 'Searching for real photos'}</div>}
          {job?.mode === 'real' && job.result?.type === 'error' && <div className="banner error floating glass"><div><b>No real photos yet.</b> {job.result.text}</div><button className="primary sm" onClick={() => run('real', '')}>Try again</button></div>}
          {real && (item?.hasReal || photosIn) ? (
            <RealView version={realVersion} base={itemUrl(base, { kind, slug })} speak={(t) => speaker.say(t, base)} onAsk={(p) => { setSideOpen(true); setTab('ask'); ask(`Explain the ${p} in more detail.`); }}
              onRefind={() => run('real', '')} busy={running} naming={photosIn} />
          ) : showFrame ? (
            <iframe key={frameKey} ref={frame} src={src} title="model" allow="fullscreen; autoplay; clipboard-write; microphone" />
          ) : (
            <BuildPlaceholder job={job} status={status} elapsed={elapsed} kind={kind}
              onRetry={() => run('retry', item?.prompt || plain(item?.title || ''))} />
          )}
        </section>

        <aside className="v-side" hidden={!sideOpen}>
          <div className="v-tabs">
            <button className={tab === 'ask' ? 'on' : ''} onClick={() => setTab('ask')}>Ask</button>
            <button className={tab === 'change' ? 'on' : ''} onClick={() => setTab('change')}>Change</button>
            <button className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')}>Build log {buildRunning && <i className="pulse" />}</button>
          </div>
          {err && <div className="banner error">{err}</div>}

          {tab === 'log' && <LogPane job={job} item={item} elapsed={elapsed} onCancel={() => job && api.cancel(job.id)} />}

          {tab === 'change' && (
            <div className="pane">
              <p className="muted small">Say what to change, in a few words. Gemini rewrites it and the checker tests it again.</p>
              <textarea rows={4} value={change} onChange={(e) => setChange(e.target.value)} disabled={running}
                placeholder={isModel ? 'e.g. Add a turbo and let me hear it spool up' : kind === 'diagram' ? 'e.g. Show what happens when the list is already sorted' : kind === 'circuit' ? 'e.g. Add a button that resets the counter' : 'e.g. Add a settings page with a sound on/off switch'}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (change.trim()) { run('refine', change.trim()); setChange(''); } } }} />
              <div className="row-btns">
                <Mic disabled={running} onText={(t) => setChange((c) => (c.trim() ? `${c.trim()} ${t}` : t))} />
                <button className="primary grow" disabled={running || !change.trim()} onClick={() => { run('refine', change.trim()); setChange(''); }}>
                  {running ? 'Busy…' : 'Apply change'}
                </button>
              </div>
              <div className="chips small">
                {CHANGES[kind].map((c) => (
                  <button key={c} className="chip" disabled={running} onClick={() => setChange(c)}>{c}</button>
                ))}
              </div>
              <div className="sec-label">History</div>
              <ol className="history">
                <li><b>Created</b> {item?.prompt} <span className="muted">{ago(item?.created)}</span></li>
                {(item?.history || []).map((h, i) => (
                  <li key={i}><b>{h.mode === 'fix' ? 'Fixed' : h.mode === 'retry' ? 'Rebuilt' : 'Changed'}</b> {h.mode === 'fix' ? 'an error' : h.prompt} <span className="muted">{ago(h.at)}</span></li>
                ))}
              </ol>
              {item?.brief && (
                <details className="brief">
                  <summary>The plan Workshop wrote from your request</summary>
                  <p className="small">{item.brief}</p>
                </details>
              )}
            </div>
          )}

          {tab === 'ask' && (
            <div className="pane chat">
              <div className="chat-log">
                {!(item?.chat?.length) && !(job?.mode === 'ask' && job.running) && (
                  <p className="muted small">Ask anything about {{ model: 'this machine', diagram: 'this idea', circuit: 'this circuit', project: 'this app' }[kind]}. {kind !== 'project' && 'Or click a part and press "Ask".'} Type, or press the mic and talk.</p>
                )}
                {(item?.chat || []).map((c, i) => (
                  <div key={i} className="qa">
                    <div className="q">{c.q}</div>
                    <div className="a"><Md text={c.a} /></div>
                    <button className="link small" onClick={() => (speaker.state === 'idle' ? speaker.say(c.a, base) : speaker.stop())}>{speaker.state === 'idle' ? 'Explain aloud' : speaker.state === 'loading' ? 'Getting the voice…' : 'Stop'}</button>
                  </div>
                ))}
                {job?.mode === 'ask' && (job.running || job.result?.type === 'error') && (
                  <div className="qa">
                    <div className="q">{job.question}</div>
                    <div className="a">{job.answer ? <Md text={job.answer} /> : job.running ? <span className="typing">Thinking</span> : ''}</div>
                    {job.result?.type === 'error' && <div className="banner error">{job.result.text}</div>}
                  </div>
                )}
              </div>
              <div className="chat-input">
                <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} disabled={running} placeholder={running ? 'Busy…' : 'Ask a question'}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} />
                <Mic disabled={running} onText={(t) => ask(t)} title="Ask by voice: click and speak" />
                <button className="primary" disabled={running || !question.trim()} onClick={() => ask()}>Ask</button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

function BuildPlaceholder({ job, status, elapsed, kind, onRetry }: { job?: JobState; status: string; elapsed: number; kind: Kind; onRetry: () => void }) {
  const last = useMemo(() => [...(job?.events || [])].reverse().find((e) => e.type === 'log'), [job]);
  if (status === 'failed' || (job && !job.running && job.result?.type === 'error')) {
    return (
      <div className="placeholder">
        <div className="ph-icon fail">!</div>
        <h3>The build did not finish</h3>
        <p className="muted">{job?.result?.text || 'Nothing was written. Try again.'}</p>
        <button className="primary" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  return (
    <div className="placeholder">
      <div className="gear-spin" />
      <h3>{{ model: 'Building your model', diagram: 'Drawing your diagram', circuit: 'Designing your circuit', project: 'Building your app' }[kind]}</h3>
      {job?.title && <p className="lede-q">{plain(job.title)}</p>}
      <p className="muted">{last?.text?.slice(0, 160) || 'Starting…'}</p>
      <p className="mono small muted">{fmt(elapsed)}{job?.chars ? ` · ${Math.round(job.chars / 100) / 10}k characters written` : ''} · usually 1 to 4 minutes</p>
    </div>
  );
}

function LogPane({ job, item, elapsed, onCancel }: { job?: JobState; item?: Item; elapsed: number; onCancel: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [job?.events.length]);
  const evs = (job?.events || []).filter((e) => e.type !== 'delta' && e.type !== 'progress');
  if (!job || job.mode === 'ask') {
    return (
      <div className="pane">
        <p className="muted small">No build running.</p>
        {item?.last_reply && <><div className="sec-label">Last result</div><p className="small">{item.last_reply}</p></>}
        {item?.gemini_model && <p className="muted small">Built with {item.gemini_model}.</p>}
      </div>
    );
  }
  return (
    <div className="pane log">
      <div className="log-head">
        <span>{job.running ? <><i className="pulse" /> Working · {fmt(elapsed)}{job.chars ? ` · ${Math.round(job.chars / 100) / 10}k chars` : ''}</> : job.result?.type === 'done' ? `Finished in ${fmt(job.result.secs || 0)}` : 'Stopped'}</span>
        {job.running && <button className="danger sm" onClick={onCancel}>Cancel</button>}
      </div>
      <ul className="log-list">
        {evs.map((e, i) => <LogLine key={i} e={e} />)}
      </ul>
      <div ref={end} />
    </div>
  );
}

function LogLine({ e }: { e: JobEvent }) {
  if (e.type === 'start') return <li className="sys">Started</li>;
  if (e.type === 'planned') return <li className="say"><b>Plan:</b> {e.brief?.slice(0, 600)}{(e.brief?.length || 0) > 600 ? '…' : ''}</li>;
  if (e.type === 'done') return <li className={e.problems ? 'warn' : 'good'}>{e.problems ? `Finished, but the check found problems:\n${e.problems}` : `Done. ${e.text || ''}`}</li>;
  if (e.type === 'error') return <li className="bad">{e.text}</li>;
  return <li className={e.good ? 'good' : e.warn ? 'warn' : 'step'}>{e.text}</li>;
}
