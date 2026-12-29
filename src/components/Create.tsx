import { useState } from 'react';
import { Item, kindIcon, plain, thumbUrl } from '../lib/api';
import { CreateTab, Route, StartReq } from '../App';
import Mic from './Mic';

interface Props {
  tab: CreateTab;
  setTab: (k: CreateTab) => void;
  go: (r: Route) => void;
  start: (req: StartReq) => Promise<{ id: string; slug: string | null }>;
  items: Item[];
  base: string;
}

const TABS: Record<CreateTab, { label: string; hero: JSX.Element; lede: string; placeholder: string; button: string; ideas: string[] }> = {
  model: {
    label: 'Explain a machine',
    hero: <>What do you want to <em>see working</em>?</>,
    lede: 'Just name it: "v8", "turbo", "keyboard switch". Workshop works out what you mean, plans every part and builds a 3D model you can play, slow down, explode, cut open, hear and ask about.',
    placeholder: 'e.g. turbocharger',
    button: 'Build model',
    ideas: ['V8 engine', 'Turbocharger', 'Mechanical keyboard switch', 'Jet engine', 'Mechanical watch', 'Car differential', 'Pin tumbler lock', 'Human heart', 'Manual gearbox', 'Refrigerator', 'Sewing machine', 'Disc brake'],
  },
  diagram: {
    label: 'Explain an idea',
    hero: <>Which <em>idea</em> should make sense?</>,
    lede: 'For things without a shape: algorithms, networks, AI, money, maths. Name it and Workshop simulates it step by step on a real example, so you can watch it happen, change the settings and solve small challenges with it.',
    placeholder: 'e.g. how encryption works',
    button: 'Build diagram',
    ideas: ['Quicksort', 'How the internet sends a message', 'Public-key encryption', 'How AI attention works', 'Compound interest', 'Binary search', 'Supply and demand', 'Why queues get so long', 'Hash table', 'Shortest path on a map', 'PID controller', 'How a neural network learns'],
  },
  circuit: {
    label: 'Build a circuit',
    hero: <>Which <em>circuit</em> should come alive?</>,
    lede: 'Analog or digital. Name it in a few words and Workshop designs the schematic, picks the values and runs it live: current flows, LEDs light, switches click and the scope draws the voltages.',
    placeholder: 'e.g. LED that blinks',
    button: 'Build circuit',
    ideas: ['LED blinker with a 555', 'Transistor as a switch', 'Op-amp amplifier', 'RC low-pass filter', 'Bridge rectifier', 'Half adder from logic gates', 'Binary counter with LEDs', 'Light-up doorbell with a buzzer', 'Relay controlling a lamp', 'Voltage divider with a pot'],
  },
  project: {
    label: 'Build an app',
    hero: <>What should I <em>build</em> for you?</>,
    lede: 'An app, tool, game or website. A few words is enough; Workshop fills in the features, writes it, checks it, and it runs right here. Then keep changing it in plain words.',
    placeholder: 'e.g. habit tracker',
    button: 'Build app',
    ideas: ['Pomodoro timer with stats', 'Budget tracker with charts', 'Solar system simulator', 'Typing speed game', 'Recipe book', 'Habit tracker with streaks', 'Drum machine', 'Engineering unit converter'],
  },
};
const LEVELS = [
  { k: 'simple', label: 'Simple', hint: 'for kids, plain words' },
  { k: 'standard', label: 'Standard', hint: 'clear, a little detail' },
  { k: 'expert', label: 'Expert', hint: 'real terms and numbers' },
];

export default function Create({ tab, setTab, go, start, items, base }: Props) {
  const [prompt, setPrompt] = useState('');
  const [level, setLevel] = useState(() => localStorage.getItem('ws.level') || 'standard');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const t = TABS[tab];
  const recent = items.filter((i) => i.kind === tab && i.status !== 'failed').slice(0, 4);

  async function submit(text = prompt) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setErr('');
    try {
      const info = await start({ kind: tab, mode: 'new', prompt: text.trim(), level: tab === 'project' ? undefined : level });
      setPrompt('');
      go({ view: 'pending', id: info.id });
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="create">
      <div className="create-inner">
        <div className="tabs-big">
          {(Object.keys(TABS) as CreateTab[]).map((k) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{TABS[k].label}</button>
          ))}
        </div>
        <h1 className="hero">{t.hero}</h1>
        <p className="lede">{t.lede}</p>
        <div className="prompt-box">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t.placeholder}
            rows={2}
            autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
          />
          <div className="prompt-row">
            <Mic onText={(s) => setPrompt((p) => (p.trim() ? `${p.trim()} ${s}` : s))} />
            {tab !== 'project' && (
              <div className="seg">
                {LEVELS.map((l) => (
                  <button key={l.k} className={level === l.k ? 'on' : ''} title={l.hint} onClick={() => { setLevel(l.k); localStorage.setItem('ws.level', l.k); }}>{l.label}</button>
                ))}
              </div>
            )}
            <span className="muted small grow">A few words is enough · free Gemini AI</span>
            <button className="primary" disabled={!prompt.trim() || busy} onClick={() => submit()}>
              {busy ? 'Starting…' : t.button}
            </button>
          </div>
        </div>
        {err && <div className="banner error">{err}</div>}
        <div className="sec-label">Try one</div>
        <div className="chips">
          {t.ideas.map((s) => (
            <button key={s} className="chip" onClick={() => setPrompt(s)}>{s}</button>
          ))}
        </div>
        {recent.length > 0 && (
          <>
            <div className="sec-label">Your recent {{ model: 'models', diagram: 'ideas', circuit: 'circuits', project: 'apps' }[tab]}</div>
            <div className="mini-grid">
              {recent.map((it) => (
                <button key={it.slug} className="mini-card" onClick={() => go({ view: 'item', kind: it.kind, slug: it.slug })}>
                  {it.hasThumb ? <img src={thumbUrl(base, it)} alt="" /> : <div className="thumb-empty">{kindIcon(it.kind)}</div>}
                  <span>{plain(it.title)}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
