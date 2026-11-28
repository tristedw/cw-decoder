import { describe, it, expect } from 'vitest';
import { synthCw, concat } from '../src/synth/cw';
import { decode, cer, clean } from './helpers';

const QSO = 'CQ CQ DE VE7ABC VE7ABC K';
const PANGRAM = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';

describe('clean signal', () => {
  it('decodes 20 wpm exactly', () => {
    expect(clean(decode(synthCw(QSO, { tailS: 2 })))).toBe(QSO);
  });

  for (const wpm of [5, 12, 25, 35, 50]) {
    it(`decodes ${wpm} wpm`, () => {
      const got = decode(synthCw(PANGRAM, { wpm, tailS: 3 }));
      expect(cer(got, PANGRAM)).toBeLessThan(0.02);
    });
  }

  for (const tone of [400, 700, 1000]) {
    it(`finds a ${tone} Hz tone`, () => {
      expect(clean(decode(synthCw(QSO, { tone, tailS: 2 })))).toBe(QSO);
    });
  }

  it('works at 44.1 kHz', () => {
    expect(clean(decode(synthCw(QSO, { sampleRate: 44100, tailS: 2 }), 44100))).toBe(QSO);
  });
});

describe('real world conditions', () => {
  // averaged over a few noise seeds so one unlucky run does not decide it
  const noisy = (snrDb: number) => {
    const r = [1, 2, 3, 4, 5, 6].map((seed) => cer(decode(synthCw(PANGRAM, { snrDb, tailS: 2, seed })), PANGRAM));
    return r.reduce((x, y) => x + y) / r.length;
  };

  it('copes with noise at 0 dB in 2.5 kHz', () => {
    expect(noisy(0)).toBeLessThan(0.03);
  });

  it('copes with noise at -3 dB in 2.5 kHz', () => {
    expect(noisy(-3)).toBeLessThan(0.1);
  });

  // this is about where it gives out, kept as a guard against regressions
  it('still gets most of it at -6 dB in 2.5 kHz', () => {
    expect(noisy(-6)).toBeLessThan(0.3);
  });

  it('copes with 15 dB of fading', () => {
    const got = decode(synthCw(PANGRAM, { snrDb: 6, qsbDepthDb: 15, qsbPeriodS: 3, tailS: 2 }));
    expect(cer(got, PANGRAM)).toBeLessThan(0.08);
  });

  it('copes with a sloppy hand key', () => {
    const got = decode(synthCw(PANGRAM, { jitter: 0.12, snrDb: 10, tailS: 2, seed: 7 }));
    expect(cer(got, PANGRAM)).toBeLessThan(0.08);
  });

  it('copes with heavy weighting', () => {
    for (const dahRatio of [2.5, 4]) {
      const got = decode(synthCw(PANGRAM, { dahRatio, tailS: 2 }));
      expect(cer(got, PANGRAM)).toBeLessThan(0.05);
    }
  });

  it('follows a speed change', () => {
    const a = 'CQ CQ DE VE7ABC VE7ABC K';
    const b = 'VE7ABC DE K7XYZ GM UR 599 NAME JIM HW';
    const got = decode(concat(synthCw(a, { wpm: 18 }), synthCw(b, { wpm: 32, tailS: 2 })));
    expect(cer(got, `${a} ${b}`)).toBeLessThan(0.08);
  });

  it('stays quiet on noise alone', () => {
    const got = decode(synthCw('', { snrDb: 0, leadS: 5, tailS: 5 }));
    expect(clean(got)).toBe('');
  });

  it('does not print garbage after the signal goes away', () => {
    const got = decode(concat(synthCw(QSO, { snrDb: 3, tailS: 0.5 }), synthCw('', { snrDb: 3, leadS: 6 })));
    expect(cer(got, QSO)).toBeLessThan(0.1);
  });

  it('stays quiet on clicks and noise with nothing sent', () => {
    for (const seed of [1, 2, 3]) {
      const got = decode(synthCw('', { snrDb: 6, clicks: 3, leadS: 10, tailS: 10, seed }));
      expect(clean(got)).toBe('');
    }
  });

  it('decodes through clicks', () => {
    const got = decode(synthCw(PANGRAM, { snrDb: 6, clicks: 2, tailS: 2, seed: 5 }));
    expect(cer(got, PANGRAM)).toBeLessThan(0.05);
  });

  it('decodes on a manually set tone', () => {
    expect(clean(decode(synthCw(QSO, { tone: 820, tailS: 2 }), 48000, 820))).toBe(QSO);
  });
});
