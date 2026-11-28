import { readFileSync } from 'node:fs';
import { CwDecoder } from '../src/decode/decoder';

// prints every mark and gap the decoder measured between two times, for
// working out why a stretch of real audio decodes badly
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
const [path, from, to] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
const { x, sr } = readWav(path);
let t = 0;
let out = '';
const d = new CwDecoder(sr, { onText: (s) => (out += s) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const a = d as any;
const tm = a.timer;
const om = tm.mark.bind(tm);
const os = tm.space.bind(tm);
const rows: string[] = [];
const inside = () => t >= from && t <= to;
tm.mark = (ms: number, q: number) => {
  if (inside()) rows.push(`${t.toFixed(2)} M ${ms.toFixed(0).padStart(4)} q ${q.toFixed(2)} dit ${tm.dit.toFixed(0)} dah ${tm.dah.toFixed(0)} u ${tm.unit.toFixed(0)} tone ${a.finder.tone?.toFixed(0)} ref ${a.slicer.ref.toFixed(4)} mark ${a.slicer.mark.toFixed(4)} sp ${a.slicer.space.toFixed(4)} acq ${tm.acquiring} | ${out.slice(-12)}`);
  om(ms, q);
};
tm.space = (ms: number) => {
  if (inside()) rows.push(`${t.toFixed(2)}   s ${ms.toFixed(0).padStart(4)}`);
  os(ms);
};
for (let i = 0; i < x.length; i += 128) {
  t = i / sr;
  d.process(x.subarray(i, i + 128));
}
console.log(rows.join('\n'));
