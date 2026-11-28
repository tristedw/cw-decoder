// decodes part of a recording with the time each bit of text came out,
// npx tsx scripts/span.ts file.wav 20 46
import { readFileSync } from 'node:fs';
import { CwDecoder } from '../src/decode/decoder';
const b = readFileSync(process.argv[2]);
const sr = b.readUInt32LE(24);
let pos = 12;
while (b.toString('ascii', pos, pos + 4) !== 'data') pos += 8 + b.readUInt32LE(pos + 4);
const n = b.readUInt32LE(pos + 4) / 2;
const t0 = +process.argv[3], t1 = +process.argv[4];
const x = new Float32Array(n);
for (let i = 0; i < n; i++) x[i] = b.readInt16LE(pos + 8 + i * 2) / 32768;
let t = 0;
const d = new CwDecoder(sr, { onText: (s) => process.stdout.write(`[${t.toFixed(2)} ${s}]`) });
for (let i = 0; i < x.length; i += 128) { t = i / sr; if (t > t1) break; if (t >= t0) d.process(x.subarray(i, i + 128)); }
console.log();
