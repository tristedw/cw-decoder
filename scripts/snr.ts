import { synthCw } from '../src/synth/cw';
import { decode, cer } from '../test/helpers';
const P = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';
for (const snr of [3, 0, -3, -6]) {
  const r = [1, 2, 3, 4, 5, 6].map((seed) => cer(decode(synthCw(P, { snrDb: snr, tailS: 2, seed })), P));
  console.log(`snr ${snr} dB: avg cer ${(r.reduce((a, b) => a + b) / r.length).toFixed(3)} worst ${Math.max(...r).toFixed(3)}`);
}
