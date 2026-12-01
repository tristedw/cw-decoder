import { synthCw } from '../src/synth/cw';
import { decode, cer } from '../test/helpers';

// wider weak signal set for tuning, more seeds and speeds than weak.ts
const P = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';
const SEEDS = (process.env.SEEDS ?? '1,2,3,4,5,6,7,8,9,10,11,12').split(',').map(Number);
const wpm = (seed: number) => [12, 18, 24, 30][seed % 4];
const rows: [string, (seed: number) => Float32Array][] = [
  ['-3 dB', (seed) => synthCw(P, { snrDb: -3, seed, tailS: 2, wpm: wpm(seed) })],
  ['-6 dB', (seed) => synthCw(P, { snrDb: -6, seed, tailS: 2, wpm: wpm(seed) })],
  ['-9 dB', (seed) => synthCw(P, { snrDb: -9, seed, tailS: 2, wpm: wpm(seed) })],
  ['-6 jit', (seed) => synthCw(P, { snrDb: -6, jitter: 0.1, seed, tailS: 2, wpm: wpm(seed) })],
  ['qsb 6/15', (seed) => synthCw(P, { snrDb: 6, qsbDepthDb: 15, qsbPeriodS: 3, seed, tailS: 2, wpm: wpm(seed) })],
  ['qsb 0/10', (seed) => synthCw(P, { snrDb: 0, qsbDepthDb: 10, qsbPeriodS: 4, seed, tailS: 2, wpm: wpm(seed) })],
  ['jit .2', (seed) => synthCw(P, { snrDb: 10, jitter: 0.2, seed, tailS: 2, wpm: wpm(seed) })],
];
const only = process.env.ONLY;
let all = 0;
let n = 0;
for (const [name, gen] of rows) {
  if (only && !name.startsWith(only)) continue;
  let sum = 0;
  for (const s of SEEDS) {
    const got = decode(gen(s));
    if (process.env.SHOW) console.log(`   ${s} ${wpm(s)} ${got}`);
    sum += cer(got, P);
  }
  const avg = sum / SEEDS.length;
  all += avg;
  n++;
  console.log(`${name.padEnd(10)} cer ${avg.toFixed(3)}`);
}
console.log(`mean ${(all / n).toFixed(3)}`);
