import { useEffect, useRef, useState } from 'react';
import { micEvent, recordVoice } from '../lib/api';

type State = 'idle' | 'wait' | 'rec' | 'busy';

/** Voice typing: click, talk, and it stops by itself when you pause (or click again). */
export default function Mic({ onText, disabled, title = 'Voice typing: click and speak' }: { onText: (t: string) => void; disabled?: boolean; title?: string }) {
  const [state, setStateRaw] = useState<State>('idle');
  const [err, setErr] = useState('');
  const now = useRef<State>('idle');
  const rec = useRef<Awaited<ReturnType<typeof recordVoice>> | null>(null);
  const meter = useRef<HTMLElement>(null);
  const gone = useRef(false);
  const setState = (s: State) => {
    if ((now.current === 'idle' || now.current === 'busy') !== (s === 'idle' || s === 'busy')) dispatchEvent(new CustomEvent(micEvent, { detail: s === 'wait' || s === 'rec' }));
    now.current = s;
    if (!gone.current) setStateRaw(s);
  };
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; rec.current?.cancel(); rec.current = null; if (now.current !== 'idle') setState('idle'); };
  }, []);

  async function begin() {
    setErr('');
    setState('wait');
    try {
      const r = await recordVoice({
        onLive: () => now.current === 'wait' && setState('rec'),
        onLevel: (v) => { if (meter.current) meter.current.style.transform = `scale(${(1 + v * 0.7).toFixed(2)})`; },
        onEnd: () => end(),
      });
      if (gone.current) return r.cancel();
      rec.current = r;
    } catch (e: any) {
      setErr(e?.name === 'NotAllowedError' ? 'Microphone access was blocked' : e?.name === 'NotFoundError' ? 'No microphone found' : 'The microphone could not start');
      setState('idle');
    }
  }
  async function end() {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    setState('busy');
    try {
      const t = (await r.stop()).trim();
      if (gone.current) return;
      if (t) onText(t); else setErr('I did not hear any words');
    } catch (e: any) { setErr(String(e).slice(0, 120)); }
    setState('idle');
  }

  const tip = state === 'wait' ? 'Starting the microphone…' : state === 'rec' ? 'Listening. Pause when you are done.' : state === 'busy' ? 'Writing it down…' : '';
  return (
    <span className="mic-wrap">
      <button type="button" className={`mic ${state}`} disabled={disabled || state === 'busy' || state === 'wait'} onClick={() => (state === 'rec' ? end() : begin())} title={tip || title} aria-label="Voice typing">
        {state === 'rec' && <i className="mic-level" ref={meter} />}
        {state === 'busy' || state === 'wait' ? <i className="mic-spin" /> : (
          <svg viewBox="0 0 24 24" width="18" height="18"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></svg>
        )}
      </button>
      {tip && <span className="mic-tip" role="status">{tip}</span>}
      {err && !tip && <span className="mic-err">{err}</span>}
    </span>
  );
}
