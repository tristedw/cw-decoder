import { synthCw } from '../src/synth/cw';
import { CwDecoder } from '../src/decode/decoder';
function mix(parts: { x: Float32Array; at: number }[]) {
  const n = Math.max(...parts.map((p) => p.at + p.x.length));
  const out = new Float32Array(n);
  for (const p of parts) for (let i = 0; i < p.x.length; i++) out[p.at + i] += p.x[i];
  return out;
}
const sr = 48000;
const seed = Number(process.argv[2] ?? 1);
const run = synthCw('CQ TEST TI8X', { wpm: 30, tone: 600, amplitude: 0.4, snrDb: 12, leadS: 0.6, tailS: 0, seed });
const call = synthCw('VE7NW VE7NW', { wpm: 28, tone: 647, amplitude: 0.15, leadS: 0, tailS: 2, seed: seed + 10 });
const gap = Math.round(sr * (0.05 + 0.04 * seed));
console.log(`caller starts at ${((run.length + gap) / sr).toFixed(2)} s`);
const audio = mix([{ x: run, at: 0 }, { x: call, at: run.length + gap }]);
let t = 0;
let out = '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const d: any = new CwDecoder(sr, { onText: (s: string) => (out += s) });
const tm = d.timer;
const om = tm.mark.bind(tm);
const os = tm.space.bind(tm);
const oi = tm.idle.bind(tm);
let lastTone = 0;
tm.mark = (ms: number, q: number) => {
  if (t > 5.5) console.log(`${t.toFixed(2)} M ${ms.toFixed(0)} q ${q.toFixed(2)} tone ${d.finder.tone?.toFixed(0)} avoid ${d.detector.avoidHz?.toFixed(0)} acq ${tm.acquiring} dit ${tm.dit.toFixed(0)} | ${out}`);
  om(ms, q);
};
tm.space = (ms: number) => {
  if (t > 5.5) console.log(`${t.toFixed(2)}   s ${ms.toFixed(0)}`);
  os(ms);
};
tm.idle = (ms: number) => oi(ms);
for (let i = 0; i < audio.length; i += 128) {
  t = i / sr;
  d.process(audio.subarray(i, i + 128));
  const tone = Math.round(d.finder.tone ?? 0);
  if (tone !== lastTone) {
    console.log(`${t.toFixed(2)} tone now ${tone}`);
    lastTone = tone;
  }
}
console.log(out);
