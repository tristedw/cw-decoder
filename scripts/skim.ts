import { readFileSync } from 'node:fs';
import { CwDecoder } from '../src/decode/decoder';
import { Skimmer } from '../src/decode/skimmer';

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

// runs the main decoder plus the skimmer over a wav and prints every lane
for (const path of process.argv.slice(2)) {
  const { x, sr } = readWav(path);
  let main = '';
  const d = new CwDecoder(sr, { onText: (s, c) => (main += c < 0.6 ? s.toLowerCase() : s) });
  const sk = new Skimmer(sr);
  const lanes = new Map<number, { tone: number; text: string }>();
  const t0 = performance.now();
  for (let i = 0; i < x.length; i += 128) {
    const b = x.subarray(i, i + 128);
    d.process(b);
    sk.process(b, d);
    if (i % (128 * 100) === 0) {
      for (const u of sk.take()) {
        const l = lanes.get(u.id) ?? { tone: u.tone, text: '' };
        l.text += [...u.text].map((ch, k) => ((u.conf[k] ?? 1) < 0.6 ? ch.toLowerCase() : ch)).join('');
        lanes.set(u.id, l);
      }
    }
  }
  const secs = x.length / sr;
  console.log(`== ${path.split('/').pop()}  ${(((performance.now() - t0) / 1000 / secs) * 100).toFixed(1)}% of real time`);
  console.log(`main: ${main.trim()}`);
  for (const [id, l] of lanes) if (l.text.trim()) console.log(`lane ${id} ${Math.round(l.tone)} Hz: ${l.text.trim()}`);
}
