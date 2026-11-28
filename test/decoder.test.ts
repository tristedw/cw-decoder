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

describe('handing off between stations', () => {
  // a loud run station signs off and a weaker caller starts right away, 47 Hz
  // up. the caller's first letter used to get eaten in the switch
  function mix(parts: { x: Float32Array; at: number }[]) {
    const n = Math.max(...parts.map((p) => p.at + p.x.length));
    const out = new Float32Array(n);
    for (const p of parts) for (let i = 0; i < p.x.length; i++) out[p.at + i] += p.x[i];
    return out;
  }

  it('keeps the start of a caller right after the run station', () => {
    let ok = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const run = synthCw('CQ TEST TI8X', { wpm: 30, tone: 600, amplitude: 0.4, snrDb: 12, leadS: 0.6, tailS: 0, seed });
      const call = synthCw('VE7NW VE7NW', { wpm: 28, tone: 647, amplitude: 0.15, leadS: 0, tailS: 2, seed: seed + 10 });
      const gap = Math.round(48000 * (0.05 + 0.04 * seed));
      const got = decode(mix([{ x: run, at: 0 }, { x: call, at: run.length + gap }]));
      if ((got.split('TI8X')[1] ?? '').trim().split(' ')[0] === 'VE7NW') ok++;
    }
    expect(ok).toBeGreaterThanOrEqual(5);
  });
});
