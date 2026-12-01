import { synthCw } from '../src/synth/cw';
import { decode, cer } from '../test/helpers';

// Average character error rate on weak and fading signals over a spread of
// seeds and speeds, one number per condition, to tune the front end against
const P = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';
const SEEDS = [1, 2, 3, 4, 5, 6];
const rows: [string, (seed: number) => Float32Array][] = [
  ['-3 dB', (seed) => synthCw(P, { snrDb: -3, seed, tailS: 2, wpm: 18 + (seed % 3) * 6 })],
  ['-6 dB', (seed) => synthCw(P, { snrDb: -6, seed, tailS: 2, wpm: 18 + (seed % 3) * 6 })],
  ['-9 dB', (seed) => synthCw(P, { snrDb: -9, seed, tailS: 2, wpm: 18 + (seed % 3) * 6 })],
  ['qsb 6/15', (seed) => synthCw(P, { snrDb: 6, qsbDepthDb: 15, qsbPeriodS: 3, seed, tailS: 2, wpm: 18 + (seed % 3) * 6 })],
  ['qsb 0/10', (seed) => synthCw(P, { snrDb: 0, qsbDepthDb: 10, qsbPeriodS: 4, seed, tailS: 2, wpm: 18 + (seed % 3) * 6 })],
];
let all = 0;
for (const [name, gen] of rows) {
  let sum = 0;
  for (const s of SEEDS) {
    const got = decode(gen(s));
    if (process.env.SHOW) console.log(`   ${s} ${got}`);
    sum += cer(got, P);
  }
  const avg = sum / SEEDS.length;
  all += avg;
  console.log(`${name.padEnd(10)} cer ${avg.toFixed(3)}`);
}
console.log(`mean ${(all / rows.length).toFixed(3)}`);
