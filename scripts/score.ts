import { readFileSync, readdirSync } from 'node:fs';
import { CwDecoder } from '../src/decode/decoder';

// rough score over the real recordings: whole words we know were sent count
// for, everything else counts against. only for comparing settings
const GOOD = new Set(['WH7T', 'VE7NW', '5NN', '31', 'TEST', 'CQ', 'TU', 'K1MC', 'KN7K', 'KN7T', 'W1GD', 'W1PD', 'PR1T', 'WB4', 'HI8WW', 'JA1XGI', 'JO4MTH', 'JH7VHZ', 'JA3KQN', 'TI8X', 'N1UR', 'KG4CRO', 'W1CTN', 'DP9A', '3', '25', '5']);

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

let good = 0;
let junk = 0;
const junkWords: string[] = [];
for (const f of readdirSync('samples').filter((f) => f.endsWith('.wav'))) {
  const { x, sr } = readWav(`samples/${f}`);
  let text = '';
  const d = new CwDecoder(sr, { onText: (s) => (text += s) });
  for (let i = 0; i < x.length; i += 128) d.process(x.subarray(i, i + 128));
  let g0 = good;
  let j0 = junk;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (GOOD.has(w)) good++;
    else {
      junk++;
      if (process.env.SHOW) junkWords.push(w);
    }
  }
  if (process.env.PER) console.log(`  ${f} good ${good - g0} junk ${junk - j0}`);
}
console.log(`good ${good} junk ${junk} score ${good - junk * 0.5}`);
if (process.env.SHOW) console.log(junkWords.join(' '));
