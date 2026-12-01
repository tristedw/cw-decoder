import { describe, it, expect } from 'vitest';
import { synthCw } from '../src/synth/cw';
import { decode, cer } from './helpers';

const P = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';

// phase locked detection is what carries these
describe('weak signals', () => {
  it('copies -6 dB well on average', () => {
    let sum = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) sum += cer(decode(synthCw(P, { snrDb: -6, seed, tailS: 2, wpm: 18 + (seed % 3) * 6 })), P);
    expect(sum / 6).toBeLessThan(0.2);
  });

  it('gets something out of -9 dB', () => {
    let sum = 0;
    for (const seed of [1, 2, 3]) sum += cer(decode(synthCw(P, { snrDb: -9, seed, tailS: 2, wpm: 18 + (seed % 3) * 6 })), P);
    expect(sum / 3).toBeLessThan(0.8);
  });
});
