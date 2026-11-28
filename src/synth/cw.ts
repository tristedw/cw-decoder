import { encode, tokenize } from '../decode/morse';

export type SynthOptions = {
  sampleRate?: number;
  wpm?: number;
  tone?: number;
  amplitude?: number;
  // signal to noise in a 2.5 kHz bandwidth, null for no noise
  snrDb?: number | null;
  qsbDepthDb?: number;
  qsbPeriodS?: number;
  // timing slop as a fraction of each element, like a hand key
  jitter?: number;
  dahRatio?: number;
  leadS?: number;
  tailS?: number;
  rampMs?: number;
  seed?: number;
  // broadband clicks per second, like taps and pops on a mic
  clicks?: number;
  // click peak relative to the signal amplitude
  clickLevel?: number;
};

export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(next(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
  return { next, gauss };
}

type Run = { on: boolean; units: number };

function timeline(text: string, dahRatio: number): Run[] {
  const runs: Run[] = [];
  const words = text.trim().split(/\s+/).filter(Boolean);
  words.forEach((word, wi) => {
    if (wi > 0) runs.push({ on: false, units: 7 });
    tokenize(word).forEach((tok, ci) => {
      const code = encode(tok);
      if (!code) return;
      if (ci > 0) runs.push({ on: false, units: 3 });
      [...code].forEach((sym, si) => {
        if (si > 0) runs.push({ on: false, units: 1 });
        runs.push({ on: true, units: sym === '.' ? 1 : dahRatio });
      });
    });
  });
  return runs;
}

// Makes CW audio for text. Used by the tests and by the test signal in the app.
export function synthCw(text: string, o: SynthOptions = {}): Float32Array {
  const sr = o.sampleRate ?? 48000;
  const wpm = o.wpm ?? 20;
  const tone = o.tone ?? 600;
  const amp = o.amplitude ?? 0.3;
  const jitter = o.jitter ?? 0;
  const ramp = (o.rampMs ?? 5) / 1000;
  const r = rng(o.seed ?? 1);
  const ditS = 1.2 / wpm;

  const runs = timeline(text, o.dahRatio ?? 3).map((run) => {
    const slop = jitter ? 1 + jitter * r.gauss() : 1;
    return { on: run.on, n: Math.round(run.units * ditS * Math.max(0.3, slop) * sr) };
  });

  const lead = Math.round((o.leadS ?? 0.6) * sr);
  const tail = Math.round((o.tailS ?? 0.6) * sr);
  const total = lead + tail + runs.reduce((s, run) => s + run.n, 0);
  const out = new Float32Array(total);

  let pos = lead;
  for (const run of runs) {
    if (run.on) {
      const rn = Math.min(Math.round(ramp * sr), run.n >> 1);
      for (let i = 0; i < run.n; i++) {
        let e = 1;
        if (i < rn) e = 0.5 - 0.5 * Math.cos((Math.PI * i) / rn);
        else if (i >= run.n - rn) e = 0.5 - 0.5 * Math.cos((Math.PI * (run.n - i)) / rn);
        out[pos + i] = e;
      }
    }
    pos += run.n;
  }

  const depth = o.qsbDepthDb ?? 0;
  const period = o.qsbPeriodS ?? 4;
  const w = 2 * Math.PI * tone;
  for (let i = 0; i < total; i++) {
    if (out[i] === 0) continue;
    const t = i / sr;
    const g = depth ? Math.pow(10, (-depth / 20) * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / period))) : 1;
    out[i] *= amp * g * Math.sin(w * t);
  }

  if (o.clicks) {
    const level = amp * (o.clickLevel ?? 3);
    const len = Math.round(0.004 * sr);
    const count = Math.round((total / sr) * o.clicks);
    for (let k = 0; k < count; k++) {
      const at = Math.floor(r.next() * (total - len));
      for (let i = 0; i < len; i++) out[at + i] += level * r.gauss() * Math.exp(-i / (len / 4));
    }
  }

  if (o.snrDb !== undefined && o.snrDb !== null) {
    const sigma = Math.sqrt(((amp * amp) / 2 / Math.pow(10, o.snrDb / 10)) * (sr / 2 / 2500));
    for (let i = 0; i < total; i++) out[i] += sigma * r.gauss();
  }
  return out;
}

export function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
