import { readFileSync } from 'node:fs';
import { CwDecoder } from '../src/decode/decoder';

// reads a 16 bit mono wav from our own recorder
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

const { x, sr } = readWav(process.argv[2]);
let t = 0;
let line = '';
let lineStart = 0;
let lastTone = '';
const d = new CwDecoder(sr, {
  onText: (s) => {
    const tone = d.stats.tone === null ? 'none' : String(Math.round(d.stats.tone));
    if (tone !== lastTone || t - lineStart > 3) {
      if (line) console.log(`${lineStart.toFixed(1).padStart(5)}s tone ${lastTone.padStart(4)} wpm ${Math.round(d.stats.wpm)} | ${line}`);
      line = '';
      lineStart = t;
      lastTone = tone;
    }
    line += s;
  },
});
for (let i = 0; i < x.length; i += 128) {
  t = i / sr;
  d.process(x.subarray(i, i + 128));
}
console.log(`${lineStart.toFixed(1).padStart(5)}s tone ${lastTone.padStart(4)} | ${line}`);
