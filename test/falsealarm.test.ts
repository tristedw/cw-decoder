import { describe, it, expect } from 'vitest';
import { GENS, quietRun } from '../scripts/quiet';
import { rng } from '../src/synth/cw';

// nothing should come out of audio with no CW in it
describe('no CW, no copy', () => {
  for (const name of ['talking', 'two talking', 'clicks', 'hum', 'music', 'agc']) {
    it(name, () => {
      const { main, lanes } = quietRun(GENS[name](rng(17)));
      expect(main + lanes).toBe('');
    });
  }
});
