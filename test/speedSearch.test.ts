import { describe, expect, it } from 'vitest';
import { synthCw } from '../src/synth/cw';
import { searchSpeed } from '../src/decode/speedSearch';

const P = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';

describe('speed search', () => {
  for (const [wpm, snrDb] of [
    [12, 0],
    [20, -6],
    [30, -6],
    [18, -9],
  ]) {
    it(`finds ${wpm} wpm at ${snrDb} dB`, () => {
      const audio = synthCw(P, { wpm, snrDb, seed: 2, leadS: 1 }).subarray(0, 48000 * 8);
      const fit = searchSpeed(audio, 48000, 600);
      expect(fit).not.toBeNull();
      expect(Math.abs(Math.log(fit!.unit / (1200 / wpm)))).toBeLessThan(Math.log(1.2));
    });
  }

  it('finds nothing in plain noise', () => {
    const fit = searchSpeed(synthCw('', { snrDb: 0, leadS: 8, seed: 3 }), 48000, 600);
    expect(fit === null || fit.score < 0.6 || fit.marks < 10).toBe(true);
  });
});
