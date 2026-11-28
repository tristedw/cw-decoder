// pileup check, how often a caller's call comes through whole
import { synthCw, rng } from '../src/synth/cw';
import { decode, clean } from '../test/helpers';

// Pileup style check on how often a caller's call comes through whole. The
// run station sends TU and its call, a caller comes back right after on a
// nearby tone, often faster, then the run sends the exchange. Counts whole
// copies, copies with the first letter lost, and misses.

const SR = 48000;
const CALLS = ['VE7NW', 'K1ABC', 'W9XYZ', 'DL1QQ', 'JA1ZZ', 'N6MI', 'KG4CRO', 'PJ2T', 'VE3EJ', 'EA5IX', 'OH2BH', 'G4ABC', 'YB0AR', 'LZ2HM'];

function mixInto(out: Float32Array, sig: Float32Array, at: number, gain: number) {
  for (let i = 0; i < sig.length && at + i < out.length; i++) out[at + i] += sig[i] * gain;
}

function trial(seed: number, opts: { gapS: [number, number]; wpm: [number, number]; offHz: [number, number]; snrDb: number; alone?: boolean; qrm?: number }) {
  const r = rng(seed);
  const pick = <T>(a: T[]) => a[Math.floor(r.next() * a.length)];
  const span = ([a, b]: [number, number]) => a + (b - a) * r.next();
  const call = pick(CALLS);
  const runTone = 520 + r.next() * 80;
  const callTone = runTone + (r.next() < 0.5 ? -1 : 1) * span(opts.offHz);
  const wpm = Math.round(span(opts.wpm));
  const gain = 0.5 + r.next() * 0.5;

  const parts: [Float32Array, number, number][] = [];
  let t = 1;
  if (!opts.alone) {
    const tu = synthCw('TU WH7T', { wpm: 28, tone: runTone, snrDb: null, leadS: 0, tailS: 0 });
    parts.push([tu, t, 1]);
    t += tu.length / SR + span(opts.gapS);
  } else t += 1.5;
  const c = synthCw(call, { wpm, tone: callTone, snrDb: null, leadS: 0, tailS: 0, jitter: 0.05, seed });
  parts.push([c, t, gain]);
  const sent = new Set(['TU', 'WH7T', call, '5NN', '3']);
  // other callers on at the same time, weaker and further off
  for (let k = 0; k < (opts.qrm ?? 0); k++) {
    const other = CALLS.filter((x) => !sent.has(x))[Math.floor(r.next() * (CALLS.length - sent.size))];
    sent.add(other);
    const tone = runTone + (r.next() < 0.5 ? -1 : 1) * (60 + r.next() * 120);
    const o = synthCw(other, { wpm: 24 + r.next() * 16, tone, snrDb: null, leadS: 0, tailS: 0, jitter: 0.05, seed: seed + k + 1 });
    parts.push([o, t + (r.next() - 0.5) * 0.6, 0.25 + r.next() * 0.35]);
  }
  t += c.length / SR + 0.8;
  const ex = synthCw('5NN 3', { wpm: 28, tone: runTone, snrDb: null, leadS: 0, tailS: 0 });
  parts.push([ex, t, 1]);
  t += ex.length / SR + 2;

  const out = new Float32Array(Math.ceil(t * SR));
  for (const [s, at, g] of parts) mixInto(out, s, Math.round(at * SR), g * 0.5);
  // noise against the run station's level, in a 2.5 kHz bandwidth
  const a = 0.3 * 0.5;
  const sigma = Math.sqrt((a * a) / 2 / (10 ** (opts.snrDb / 10) * (2500 / (SR / 2))));
  for (let i = 0; i < out.length; i++) out[i] += r.gauss() * sigma;
  const text = clean(decode(out, SR));
  if (process.env.DEBUG) console.log(`  ${call} ${wpm} wpm ${Math.round(callTone - runTone)} Hz | ${text}`);
  const words = text.split(' ').filter(Boolean);
  const junk = words.filter((w) => !sent.has(w)).length;
  if (words.includes(call)) return { r: 'whole' as const, junk };
  if (words.some((w) => w.length >= 3 && w !== call && (w === call.slice(1) || w.endsWith(call.slice(1))))) return { r: 'clipped' as const, junk };
  return { r: 'miss' as const, junk };
}

const N = Number(process.argv[2] ?? 40);
const sets: [string, Parameters<typeof trial>[1]][] = [
  ['handoff 25-35', { gapS: [0.05, 0.35], wpm: [25, 35], offHz: [25, 60], snrDb: 12 }],
  ['handoff 35-50', { gapS: [0.05, 0.35], wpm: [35, 50], offHz: [25, 60], snrDb: 12 }],
  ['alone 40-55', { gapS: [0, 0], wpm: [40, 55], offHz: [25, 60], snrDb: 12, alone: true }],
  ['handoff weak', { gapS: [0.1, 0.4], wpm: [25, 40], offHz: [25, 60], snrDb: 3 }],
  ['fast weak', { gapS: [0.05, 0.35], wpm: [35, 50], offHz: [25, 60], snrDb: 2 }],
  ['tight 15Hz', { gapS: [0.05, 0.3], wpm: [25, 40], offHz: [10, 20], snrDb: 12 }],
  ['pileup', { gapS: [0.05, 0.3], wpm: [25, 40], offHz: [25, 50], snrDb: 12, qrm: 2 }],
];
let total = 0;
let whole = 0;
let junkAll = 0;
const only = process.argv[3];
for (const [name, o] of sets) {
  if (only && !name.startsWith(only)) continue;
  const n = { whole: 0, clipped: 0, miss: 0 };
  let junk = 0;
  for (let s = Number(process.env.FROM ?? 1); s <= N; s++) {
    const t = trial(s * 7919, o);
    n[t.r]++;
    junk += t.junk;
  }
  junkAll += junk;
  console.log(`${name.padEnd(14)} whole ${n.whole}/${N}  clipped ${n.clipped}  miss ${n.miss}  junk words ${junk}`);
  total += N;
  whole += n.whole;
}
console.log(`total whole ${whole}/${total}  junk ${junkAll}`);
