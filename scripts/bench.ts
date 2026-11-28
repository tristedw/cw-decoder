import { synthCw, concat } from '../src/synth/cw';
import { decode, cer, clean } from '../test/helpers';

const QSO = 'CQ CQ DE VE7ABC VE7ABC K';
const P = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';
const cases: [string, Float32Array, string, number?][] = [
  ['clean20', synthCw(QSO, { tailS: 2 }), QSO],
  ['5wpm', synthCw(P, { wpm: 5, tailS: 3 }), P],
  ['12wpm', synthCw(P, { wpm: 12, tailS: 3 }), P],
  ['25wpm', synthCw(P, { wpm: 25, tailS: 3 }), P],
  ['35wpm', synthCw(P, { wpm: 35, tailS: 3 }), P],
  ['50wpm', synthCw(P, { wpm: 50, tailS: 3 }), P],
  ['400Hz', synthCw(QSO, { tone: 400, tailS: 2 }), QSO],
  ['1000Hz', synthCw(QSO, { tone: 1000, tailS: 2 }), QSO],
  ['44k', synthCw(QSO, { sampleRate: 44100, tailS: 2 }), QSO],
  ['snr0', synthCw(P, { snrDb: 0, tailS: 2, seed: 3 }), P],
  ['snr-6', synthCw(P, { snrDb: -6, tailS: 2, seed: 4 }), P],
  ['qsb15', synthCw(P, { snrDb: 6, qsbDepthDb: 15, qsbPeriodS: 3, tailS: 2 }), P],
  ['jitter', synthCw(P, { jitter: 0.12, snrDb: 10, tailS: 2, seed: 7 }), P],
  ['w2.5', synthCw(P, { dahRatio: 2.5, tailS: 2 }), P],
  ['w4', synthCw(P, { dahRatio: 4, tailS: 2 }), P],
  ['speedchg', concat(synthCw(QSO, { wpm: 18 }), synthCw('VE7ABC DE K7XYZ GM UR 599 NAME JIM HW', { wpm: 32, tailS: 2 })), QSO + ' VE7ABC DE K7XYZ GM UR 599 NAME JIM HW'],
  ['noiseonly', synthCw('', { snrDb: 0, leadS: 5, tailS: 5 }), ''],
  ['tailnoise', concat(synthCw(QSO, { snrDb: 3, tailS: 0.5 }), synthCw('', { snrDb: 3, leadS: 6 })), QSO],
  ['manual820', synthCw(QSO, { tone: 820, tailS: 2 }), QSO, 820],
];
const only = process.argv[2];
for (const [name, audio, want, tone] of cases) {
  if (only && !name.startsWith(only)) continue;
  const sr = name === '44k' ? 44100 : 48000;
  const got = decode(audio, sr, tone);
  console.log(`${name.padEnd(10)} cer=${cer(got, want).toFixed(3)} | ${clean(got).slice(0, 110)}`);
}
for (const seed of [1, 2, 3]) {
  const got = decode(synthCw('', { snrDb: 6, clicks: 3, leadS: 10, tailS: 10, seed }));
  console.log(`clicks-only seed ${seed}: '${clean(got)}'`);
}
console.log(`clicks+text: ${cer(decode(synthCw(P, { snrDb: 6, clicks: 2, tailS: 2, seed: 5 })), P).toFixed(3)}`);
