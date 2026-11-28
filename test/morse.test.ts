import { describe, it, expect } from 'vitest';
import { encode, lookup, tokenize } from '../src/decode/morse';

describe('morse table', () => {
  it('round trips letters, numbers and prosigns', () => {
    for (const t of tokenize('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?/ <AR><SK><KN><BT>')) {
      expect(lookup(encode(t)!)).toBe(t);
    }
  });

  it('marks unknown patterns', () => {
    expect(lookup('.-.-.-.-.')).toBe('*');
  });
});
