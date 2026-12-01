import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { decode, cer } from '../test/helpers';
import { quietRun } from './quiet';
import { rng } from '../src/synth/cw';

// Checks against audio from outside: W1AW code practice with its published
// text, clean and with noise mixed in, and recordings with no CW in them at
// all (speech, old gramophone records, music). Put the files in samples/web,
// w1aw_NN.wav with w1aw_NN.txt next to it, and nocw_*.wav. They are not in
// the repo, see the readme for where they come from.

const DIR = 'samples/web';

function readWav(path: string) {
  const b = readFileSync(path);
  const sr = b.readUInt32LE(24);
  let pos = 12;
  while (b.toString('ascii', pos, pos + 4) !== 'data') pos += 8 + b.readUInt32LE(pos + 4);
  const n = b.readUInt32LE(pos + 4) / 2;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readInt16LE(pos + 8 + i * 2) / 32768;
  return { x, sr };
}

// W1AW text with the header line dropped and prosigns written the way the
// decoder writes them
function reference(path: string) {
  return readFileSync(path, 'utf8')
    .toUpperCase()
    .replace(/<BT>/g, '=')
    // the BT sign comes through as a stray byte in their text files
    .replace(/[^\x00-\x7f]/g, '=')
    .replace(/[^A-Z0-9=?/.,\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalise(s: string) {
  return s.replace(/<BT>/g, '=').replace(/<[A-Z]+>/g, ' ').replace(/\*/g, '');
}

// adds white noise for a given SNR in 2.5 kHz, against the keyed level
function withNoise(x: Float32Array, sr: number, snrDb: number, seed: number) {
  const sorted = Float32Array.from(x.subarray(0, Math.min(x.length, sr * 60)), Math.abs).sort();
  const amp = sorted[Math.floor(sorted.length * 0.995)];
  const sigma = Math.sqrt((amp * amp) / 2 / (10 ** (snrDb / 10) * (2500 / (sr / 2))));
  const r = rng(seed);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] + r.gauss() * sigma;
  return y;
}

if (!existsSync(DIR)) {
  console.log(`no ${DIR}, nothing to check`);
  process.exit(0);
}

const files = readdirSync(DIR);
const limitS = Number(process.env.LIMIT ?? 0);
for (const f of files.filter((f) => /^w1aw_.*\.wav$/.test(f)).sort()) {
  const txt = `${DIR}/${f.replace('.wav', '.txt')}`;
  if (!existsSync(txt)) continue;
  const { x, sr } = readWav(`${DIR}/${f}`);
  const ref = reference(txt);
  const cut = limitS ? x.subarray(0, sr * limitS) : x;
  // with a time limit only part of the text gets sent, so compare against
  // the same share of it
  const want = limitS ? ref.slice(0, Math.round((ref.length * cut.length) / x.length)) : ref;
  const row = [f.padEnd(12)];
  for (const snr of [null, 0, -6]) {
    const audio = snr === null ? cut : withNoise(cut, sr, snr, 7);
    const got = normalise(decode(audio, sr));
    row.push(`${snr === null ? 'clean' : `${snr} dB`} ${(cer(got, want) * 100).toFixed(1)}%`);
    if (process.env.SHOW) console.log(`   ${snr}: ${got.slice(0, 300)}`);
  }
  console.log(row.join('  '));
}

let falseChars = 0;
for (const f of files.filter((f) => /^nocw_.*\.wav$/.test(f)).sort()) {
  const { x, sr } = readWav(`${DIR}/${f}`);
  if (sr !== 48000) continue;
  const { main, lanes } = quietRun(x);
  const n = (main + lanes).replace(/\s/g, '').length;
  falseChars += n;
  console.log(`${f.padEnd(40)} ${n ? `${n} false: ${JSON.stringify(main)} ${JSON.stringify(lanes)}` : 'nothing'}`);
}
console.log(`no CW false characters ${falseChars}`);
