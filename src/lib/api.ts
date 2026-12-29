import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type Kind = 'model' | 'diagram' | 'circuit' | 'project';
export const KINDS: Kind[] = ['model', 'diagram', 'circuit', 'project'];
export type ReqKind = Kind | 'auto';
export type Mode = 'new' | 'retry' | 'refine' | 'fix' | 'ask' | 'real';

export interface Item {
  slug: string;
  kind: Kind;
  title: string;
  prompt?: string;
  level?: string;
  created?: string;
  updated?: string;
  status?: 'building' | 'ready' | 'error' | 'failed';
  hasThumb?: boolean;
  hasEntry?: boolean;
  problems?: string | null;
  brief?: string;
  subject?: string;
  hasReal?: boolean;
  gemini_model?: string;
  engine?: string;
  last_reply?: string;
  last_secs?: number;
  history?: { mode: string; prompt: string; at: string }[];
  chat?: { q: string; a: string; at: string }[];
}

export interface JobEvent {
  id: string;
  slug: string | null;
  kind: Kind | 'auto';
  mode: Mode;
  type: 'start' | 'log' | 'progress' | 'planned' | 'delta' | 'done' | 'error';
  chars?: number;
  title?: string;
  brief?: string;
  text?: string;
  good?: boolean;
  warn?: boolean;
  photos?: boolean;    // real photos are on disk, names still coming
  problems?: string;
  secs?: number;
  meta?: Item;
  resumed?: boolean;
}

export interface Boot {
  base: string;
  data: string;
  runtime: string;
  settings: Record<string, any>;
  hasKey: boolean;
  running: string[];
}

export const api = {
  bootstrap: () => invoke<Boot>('bootstrap'),
  engineStatus: () => invoke<{ ok: boolean; hasKey: boolean; message: string }>('engine_status'),
  speak: (kind: Kind, slug: string, text: string) => invoke<string>('speak', { kind, slug, text }),
  speakSet: (kind: Kind, slug: string, texts: string[]) => invoke<string[]>('speak_set', { kind, slug, texts }),
  voiceSample: (voice: string) => invoke<string>('voice_sample', { voice }),
  transcribe: (audio: string, mime: string) => invoke<string>('transcribe', { audio, mime }),
  list: (kind: Kind) => invoke<Item[]>('list_items', { kind }),
  get: (kind: Kind, slug: string) => invoke<Item | null>('get_item', { kind, slug }),
  start: (req: { kind: ReqKind; mode: Mode; slug?: string; prompt: string; level?: string }) =>
    invoke<{ id: string; slug: string | null; kind: ReqKind; mode: Mode }>('start_job', { req }),
  cancel: (id: string) => invoke<boolean>('cancel_job', { id }),
  remove: (kind: Kind, slug: string) => invoke<void>('delete_item', { kind, slug }),
  saveThumb: (kind: Kind, slug: string, data: string) => invoke<void>('save_thumb', { kind, slug, data }),
  setSetting: (key: string, value: any) => invoke<Record<string, any>>('set_setting', { key, value }),
  open: (o: { kind?: Kind; slug?: string; url?: string }) => invoke<void>('open_path', o),
  onJob: (fn: (e: JobEvent) => void) => listen<JobEvent>('job', (e) => fn(e.payload)),
};

export const folderOf = (kind: Kind) => ({ model: 'models', diagram: 'diagrams', circuit: 'circuits', project: 'projects' })[kind];
export const kindLabel = (kind: Kind) => ({ model: '3D model', diagram: 'Diagram', circuit: 'Circuit', project: 'App' })[kind];
export const kindShort = (kind: Kind) => ({ model: '3D', diagram: 'idea', circuit: 'circuit', project: 'app' })[kind];
export const kindIcon = (kind: Kind) => ({ model: '◎', diagram: '⇄', circuit: '⏚', project: '⌘' })[kind];
export const itemUrl = (base: string, it: { kind: Kind; slug: string }) => `${base}/${folderOf(it.kind)}/${it.slug}`;
export const pageUrl = (base: string, it: { kind: Kind; slug: string }) => `${base}/${folderOf(it.kind)}/${it.slug}/index.html`;
export const thumbUrl = (base: string, it: Item) => `${base}/${folderOf(it.kind)}/${it.slug}/thumb.jpg?v=${encodeURIComponent(it.updated || '')}`;
export const plain = (html?: string) => (html || '').replace(/<[^>]+>/g, '');
export function ago(iso?: string) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export type Theme = 'light' | 'dark';
export function applyAppTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('ws.theme', t);
}

/** Tells everything that makes noise (narration, machine sounds) to be quiet while the user dictates. */
export const micEvent = 'ws-mic';

const RATE = 16000;
const TAP = `registerProcessor('tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(800); this.n = 0; }
  process(inp) {
    const c = inp[0] && inp[0][0];
    if (c) for (let i = 0; i < c.length; i++) { this.b[this.n++] = c[i]; if (this.n === 800) { this.port.postMessage(this.b.slice()); this.n = 0; } }
    return true;
  }
})`;

export interface VoiceOpts {
  onLive: () => void;                 // sound is really coming in: now is the time to talk
  onLevel: (level: number) => void;   // 0..1, for the meter
  onEnd: () => void;                  // the speaker went quiet (or never spoke): stop and transcribe
}

/**
 * Records speech as 16 kHz mono WAV (what Gemini hears best; it does not support webm) and stops by itself
 * after a pause. stop() returns the text, or '' when nobody spoke.
 */
export async function recordVoice({ onLive, onLevel, onEnd }: VoiceOpts) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext({ sampleRate: RATE });
  const mod = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
  await ctx.audioWorklet.addModule(mod);
  URL.revokeObjectURL(mod);
  const src = ctx.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(ctx, 'tap', { numberOfOutputs: 0 });
  const chunks: Float32Array[] = [];   // 50 ms each
  let floor = 0.01, first = -1, last = -1, loud = 0, live = false, over = false;
  const finish = () => { if (!over) { over = true; onEnd(); } };
  tap.port.onmessage = (e: MessageEvent<Float32Array>) => {
    const c = e.data;
    let sum = 0;
    for (let i = 0; i < c.length; i++) sum += c[i] * c[i];
    const rms = Math.sqrt(sum / c.length);
    if (!live) { if (rms === 0) return; live = true; onLive(); }
    chunks.push(c);
    const i = chunks.length - 1;
    // the room's own noise: falls quickly, rises slowly
    floor = rms < floor ? floor * 0.8 + rms * 0.2 : Math.min(0.03, floor * 1.004);
    const speaking = rms > Math.max(0.006, floor * 2.6);
    loud = speaking ? loud + 1 : 0;
    if (loud >= 2) { if (first < 0) first = i - 1; last = i; }
    onLevel(Math.min(1, rms * 9));
    if (first >= 0 && i - last > 34) finish();          // 1.7 s of quiet after speaking
    else if (first < 0 && i > 180) finish();            // 9 s without a word
    else if (i > 20 * 120) finish();                    // two minutes is plenty
  };
  src.connect(tap);
  const close = () => { tap.port.onmessage = null; stream.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {}); };
  return {
    stop: async () => {
      over = true;
      close();
      if (first < 0) return '';
      const cut = chunks.slice(Math.max(0, first - 8), Math.min(chunks.length, last + 9));
      const pcm = new Int16Array(cut.length * 800);
      cut.forEach((c, k) => { for (let i = 0; i < 800; i++) pcm[k * 800 + i] = Math.max(-1, Math.min(1, c[i])) * 32767; });
      return api.transcribe(toBase64(wav(pcm)), 'audio/wav');
    },
    cancel: () => { over = true; close(); },
  };
}

function wav(pcm: Int16Array) {
  const out = new Uint8Array(44 + pcm.byteLength), v = new DataView(out.buffer);
  const str = (at: number, t: string) => { for (let i = 0; i < t.length; i++) out[at + i] = t.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.byteLength, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.byteLength, true);
  out.set(new Uint8Array(pcm.buffer), 44);
  return out;
}

function toBase64(buf: Uint8Array) {
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
