import { useEffect, useRef, useState } from 'react';
import { api, Boot, Theme } from '../lib/api';

type Status = { ok: boolean; hasKey: boolean; message: string };

const MODELS = [
  { v: '', label: 'Automatic', hint: 'the newest free Flash model, switching to another if one is busy' },
  { v: 'gemini-flash-latest', label: 'Flash', hint: 'fast and very capable' },
  { v: 'gemini-3.8-flash', label: 'Flash 3.8', hint: 'pinned version' },
  { v: 'gemini-flash-lite-latest', label: 'Flash Lite', hint: 'fastest, simpler results, the most free use per day' },
];
// Gemini's prebuilt voices that suit calm narration
const VOICES = [
  { v: 'Sulafat', hint: 'warm' }, { v: 'Achird', hint: 'friendly' }, { v: 'Vindemiatrix', hint: 'gentle' }, { v: 'Iapetus', hint: 'clear' },
  { v: 'Charon', hint: 'informative' }, { v: 'Aoede', hint: 'breezy' }, { v: 'Algieba', hint: 'smooth' }, { v: 'Despina', hint: 'smooth' },
];

export default function Settings({ boot, onSettings, status, setStatus, theme, setTheme, onKey }: {
  boot: Boot; onSettings: (s: Record<string, any>) => void; status: Status | null; setStatus: (s: Status) => void; theme: Theme; setTheme: (t: Theme) => void; onKey: (has: boolean) => void;
}) {
  const [settings, setSettings] = useState<Record<string, any>>(boot.settings || {});
  const [checking, setChecking] = useState(false);
  const [key, setKey] = useState('');
  // voice samples: made once per voice, then instant; any click stops what is playing and switches at once
  const [playing, setPlaying] = useState('');
  const [loading, setLoading] = useState<Record<string, boolean>>({});
  const [voiceErr, setVoiceErr] = useState('');
  const urls = useRef<Record<string, Promise<string>>>({});
  const audio = useRef<HTMLAudioElement | null>(null);
  const wanted = useRef('');
  function sampleUrl(v: string) {
    if (!urls.current[v]) {
      setLoading((l) => ({ ...l, [v]: true }));
      urls.current[v] = api.voiceSample(v).then((u) => `${boot.base}${u}`).finally(() => setLoading((l) => ({ ...l, [v]: false })));
      urls.current[v].catch(() => { delete urls.current[v]; });
    }
    return urls.current[v];
  }
  // get every voice ready in the background, one after another, so later clicks play straight away
  useEffect(() => {
    if (!settings.gemini_key) return;
    let stop = false;
    (async () => { for (const v of VOICES) { if (stop) break; await sampleUrl(v.v).catch(() => {}); } })();
    return () => { stop = true; audio.current?.pause(); };
  }, [settings.gemini_key]);
  async function check() {
    setChecking(true);
    try { setStatus(await api.engineStatus()); } finally { setChecking(false); }
  }
  async function set(k: string, value: any) {
    const s = await api.setSetting(k, value);
    setSettings(s);
    onSettings(s);   // so that they are still right when this page is opened again
  }
  async function saveKey() {
    if (!key.trim()) return;
    await set('gemini_key', key.trim());
    setKey('');
    onKey(true);
    check();
  }
  function stopVoice() {
    wanted.current = '';
    audio.current?.pause();
    audio.current = null;
    setPlaying('');
  }
  async function playVoice(v: string) {
    if (playing === v) { stopVoice(); return; }     // click the playing voice again to stop it
    stopVoice();
    wanted.current = v;
    setVoiceErr('');
    set('voice', v);
    try {
      const url = await sampleUrl(v);
      if (wanted.current !== v) return;             // another voice was picked while this one was loading
      const a = new Audio(url);
      audio.current = a;
      a.onended = () => { if (audio.current === a) setPlaying(''); };
      setPlaying(v);
      await a.play();
    } catch (e) {
      if (wanted.current === v) { setPlaying(''); setVoiceErr(`Could not play ${v}: ${e}`); }
    }
  }
  const voice = settings.voice || 'Sulafat';
  return (
    <div className="settings">
      <h1>Settings</h1>

      <section className="set-card">
        <h3>AI engine: Google Gemini (free)</h3>
        <p className="muted small">
          Workshop plans and builds everything with Gemini, using a free API key from Google AI Studio. The free tier allows a good
          number of builds a day; if one model is busy Workshop switches to another.
        </p>
        <div className={`engine ${status ? (status.ok ? 'ok' : 'bad') : ''}`}>
          <span className="dot big" />
          <div>
            <b>{status ? (status.ok ? 'Ready' : status.hasKey ? 'Not working' : 'No key yet') : settings.gemini_key ? 'Key saved' : 'No key yet'}</b>
            <div className="small muted">{status?.message || (settings.gemini_key ? 'Press Check to test it.' : 'Paste your key below.')}</div>
          </div>
          <button onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Check'}</button>
        </div>
        <div className="row">
          <label>API key</label>
          <input type="password" className="grow" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false}
            placeholder={settings.gemini_key ? `Saved (ends ${settings.gemini_key}). Paste a new one to replace it` : 'Paste your Gemini API key'}
            onKeyDown={(e) => e.key === 'Enter' && saveKey()} />
          <button className="primary" onClick={saveKey} disabled={!key.trim()}>Save</button>
        </div>
        <p className="small muted">
          No key? <a href="#" onClick={(e) => { e.preventDefault(); api.open({ url: 'https://aistudio.google.com/apikey' }); }}>Get one free at Google AI Studio</a>:
          sign in with Google, press "Create API key", copy it and paste it here. It is stored only on this computer, in the library's settings file.
        </p>
        <div className="row">
          <label>Model</label>
          <div className="seg">
            {MODELS.map((m) => (
              <button key={m.v} className={(settings.gemini_model || '') === m.v ? 'on' : ''} title={m.hint} onClick={() => set('gemini_model', m.v)}>{m.label}</button>
            ))}
          </div>
        </div>
      </section>

      <section className="set-card">
        <h3>Narration voice</h3>
        <p className="muted small">The voice that explains models, diagrams, circuits and answers. Click one to hear a short line and use it; click another any time to switch, or the same one again to stop.</p>
        <div className="voices">
          {VOICES.map((v) => (
            <button key={v.v} className={`${voice === v.v ? 'on' : ''} ${playing === v.v ? 'playing' : ''}`} onClick={() => playVoice(v.v)}
              title={playing === v.v ? 'Click to stop' : 'Click to hear it and use it'}>
              <b>{v.v}</b><span>{playing === v.v ? '■ playing, click to stop' : loading[v.v] && wanted.current === v.v ? 'getting ready…' : v.hint}</span>
            </button>
          ))}
        </div>
        {voiceErr && <p className="small warn-text">{voiceErr}</p>}
      </section>

      <section className="set-card">
        <h3>Look</h3>
        <div className="row">
          <label>Theme</label>
          <div className="seg">
            <button className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}>Light</button>
            <button className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}>Dark</button>
          </div>
        </div>
        <p className="small muted">Models, diagrams and circuits follow the same theme.</p>
      </section>

      <section className="set-card">
        <h3>Storage</h3>
        <div className="row"><label>Library</label><code className="path">{boot.data}</code><button onClick={() => api.open({})}>Open</button></div>
        <div className="row"><label>Runtime</label><code className="path">{boot.runtime}</code></div>
        <div className="row"><label>Local server</label><code className="path">{boot.base}</code></div>
        <p className="small muted">Deleted items are moved to the trash folder inside the library, not erased.</p>
      </section>

      <section className="set-card">
        <h3>About</h3>
        <p className="small muted">Workshop 0.4.0. 3D models run on the Workshop runtime (three.js r169), diagrams and circuits on its own simulators, fully offline once built. Real photos come from Wikimedia Commons, with credit to each photographer.</p>
      </section>
    </div>
  );
}
