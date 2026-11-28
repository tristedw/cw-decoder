import { describe, it, expect } from 'vitest';
import { isCallsign, CallSpotter, CallBook, unglue } from '../src/decode/callsign';

describe('callsigns', () => {
  it('knows real ones', () => {
    for (const c of ['WH7T', 'K1MC', 'W1PD', 'VE7ABC', 'KN7K', '9A1A', 'S50A', 'VA7XYZ/P', 'G4ABC', 'JA1ZZZ']) {
      expect(isCallsign(c), c).toBe(true);
    }
  });

  it('skips contest and qso words', () => {
    for (const w of ['5NN', '599', 'TU', 'CQ', 'TEST', '73', 'RST', 'QTH', '31', 'E', 'TT']) {
      expect(isCallsign(w), w).toBe(false);
    }
  });

  it('pulls calls out of a stream and ignores unsure ones', () => {
    const got: string[] = [];
    const s = new CallSpotter((c) => got.push(c));
    const text = 'CQ TEST WH7T K1MC 5NN 31 ';
    s.push(text, [...text].map(() => 1));
    const weak = 'N9TII ';
    s.push(weak, [1, 1, 0.3, 1, 1, 1]);
    expect(got).toEqual(['WH7T', 'K1MC']);
  });
});

describe('CallBook', () => {
  it('pulls a call out of a stray letter in front', () => {
    expect(unglue('EVE7NW')).toBe('VE7NW');
    expect(unglue('VE7NW')).toBeNull();
    expect(unglue('ETTTTE7NW')).toBeNull();
  });

  it('folds clipped copies into the full call once it is heard', () => {
    const b = new CallBook();
    const merged: string[] = [];
    b.onMerge((from, to) => merged.push(`${from}>${to}`));
    expect(b.fix('E7NW')).toBe('E7NW');
    expect(b.fix('EVE7NW')).toBe('VE7NW');
    expect(merged).toEqual(['E7NW>VE7NW']);
    expect(b.fix('E7NW')).toBe('VE7NW');
    expect(b.has('E7NW')).toBe(false);
  });

  it('swaps a wrong first letter only with enough evidence', () => {
    const b = new CallBook();
    b.fix('VE7NW');
    expect(b.fix('KE7NW', false)).toBe('VE7NW');
    expect(b.fix('XE7NW', true)).toBe('XE7NW');
    const c = new CallBook();
    for (let i = 0; i < 3; i++) c.fix('VE7NW');
    expect(c.fix('XE7NW', true)).toBe('VE7NW');
  });

  it('leaves words that are not calls alone', () => {
    const b = new CallBook();
    expect(b.fix('5NN')).toBeNull();
    expect(b.fix('TU')).toBeNull();
  });
});
