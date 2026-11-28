import { describe, it, expect } from 'vitest';
import { decodeChar, keepWord } from '../src/decode/charDecoder';

const DIT = 50;
const DAH = 150;
const U = 50;
const els = (...ms: number[]) => ms.map((m) => ({ ms: m, q: 1 }));

describe('decodeChar', () => {
  it('reads clean characters with high confidence', () => {
    const g = decodeChar(els(50, 50, 50, 150), [50, 50, 50], DIT, DAH, U);
    expect(g.text).toBe('V');
    expect(g.conf).toBeGreaterThan(0.9);
  });

  it('marks borderline timing as less sure', () => {
    const g = decodeChar(els(50, 50, 50, 105), [50, 50, 50], DIT, DAH, U);
    expect(g.text).toBe('V');
    expect(g.conf).toBeLessThan(0.75);
  });

  it('fixes a pattern that is not morse by flipping the least sure mark', () => {
    // ..-.-.  is not a character, the 95 ms mark is the weakest call
    const g = decodeChar(els(50, 50, 150, 50, 150, 95), [50, 50, 50, 50, 50], DIT, DAH, U);
    expect(g.fixed).toBe(true);
    expect(g.text).not.toBe('*');
  });

  it('splits two letters run together by a short letter gap', () => {
    // V then E with a letter gap that came out at 85 ms
    const g = decodeChar(els(50, 50, 50, 150, 50), [50, 50, 50, 85], DIT, DAH, U);
    expect(g.text).toBe('VE');
  });
});

describe('keepWord', () => {
  it('drops lone noise letters and E/I mush', () => {
    expect(keepWord(['E'], [0.7])).toBe(false);
    expect(keepWord(['T'], [0.6])).toBe(false);
    expect(keepWord(['E', 'E', 'I', 'E'], [0.7, 0.6, 0.7, 0.6])).toBe(false);
    expect(keepWord(['*', 'E'], [0.9, 0.9])).toBe(false);
    expect(keepWord(['T', 'E'], [0.9, 0.9])).toBe(false);
    expect(keepWord(['T', 'T', 'T', 'E'], [0.9, 0.9, 0.9, 0.9])).toBe(false);
    expect(keepWord(['A'], [1])).toBe(false);
  });

  it('keeps real words', () => {
    expect(keepWord(['T', 'E', 'S', 'T'], [0.9, 0.9, 0.9, 0.9])).toBe(true);
    expect(keepWord(['K'], [0.8])).toBe(true);
    expect(keepWord(['W', 'H', '7', 'T'], [0.7, 0.8, 0.9, 0.7])).toBe(true);
    expect(keepWord(['5', 'N', 'N'], [0.9, 0.9, 0.9])).toBe(true);
    expect(keepWord(['3', '1'], [0.8, 0.8])).toBe(true);
    expect(keepWord(['7'], [0.8])).toBe(true);
    expect(keepWord(['T', 'U'], [0.7, 0.7])).toBe(true);
    expect(keepWord([...'<KN>'], [0.8, 0.8, 0.8, 0.8])).toBe(true);
    expect(keepWord([...'QUICK'], [0.9, 0.9, 0.9, 0.9, 0.9])).toBe(true);
  });
});
