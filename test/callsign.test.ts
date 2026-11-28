import { describe, it, expect } from 'vitest';
import { isCallsign, CallSpotter } from '../src/decode/callsign';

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
