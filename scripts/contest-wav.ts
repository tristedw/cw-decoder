import { readFileSync } from 'node:fs';
import { CwDecoder } from '../src/decode/decoder';
import { Skimmer } from '../src/decode/skimmer';
import { WordSplitter } from '../src/decode/callsign';
import { ContestTracker } from '../src/decode/contest';

// runs a recording through the decoder and the contest tracker and prints
// the log it builds, for checking the tracker on real audio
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

for (const path of process.argv.slice(2)) {
  const { x, sr } = readWav(path);
  let t = 0;
  const tracker = new ContestTracker();
  const splitters = new Map<string, WordSplitter>();
  const tones = new Map<string, number>();
  const feed = (key: string, text: string, conf: number[], tone: number) => {
    tones.set(key, tone);
    let s = splitters.get(key);
    if (!s) {
      s = new WordSplitter((w, sure) => tracker.push({ text: w, tone: tones.get(key) ?? tone, time: t * 1000, sure }));
      splitters.set(key, s);
    }
    s.push(text, conf);
  };
  const d = new CwDecoder(sr, { onText: (s, c) => feed('main', s, [c], d.stats.tone ?? 0) });
  const sk = new Skimmer(sr);
  for (let i = 0; i < x.length; i += 128) {
    t = i / sr;
    const b = x.subarray(i, i + 128);
    d.process(b);
    sk.process(b, d);
    for (const u of sk.take()) if (u.text) feed(`lane${u.id}`, u.text, u.conf, u.tone);
  }
  console.log(`== ${path.split('/').pop()}  run ${tracker.run?.call ?? 'none'}`);
  for (const q of tracker.qsos) {
    console.log(`  ${(q.start / 1000).toFixed(1).padStart(5)}s ${q.run ?? '?'} - ${q.call.padEnd(8)} sent ${q.sent.padEnd(7)} rcvd ${q.rcvd.padEnd(8)} ${q.done ? 'done' : 'open'}${q.dupe ? ' dupe' : ''}`);
  }
  console.log(`  calling: ${tracker.pileup(t * 1000).map((c) => c.call).join(' ')}`);
}
