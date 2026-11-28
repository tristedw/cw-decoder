import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { CwDecoder } from '../src/decode/decoder';

// reads 16 bit PCM or 32 bit float wav, mixes to mono
function readWav(path: string): { samples: Float32Array; sampleRate: number } {
  const b = readFileSync(path);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`${path} is not a wav file`);
  }
  let pos = 12;
  let fmt = 0;
  let channels = 1;
  let sampleRate = 48000;
  let bits = 16;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      fmt = b.readUInt16LE(body);
      channels = b.readUInt16LE(body + 2);
      sampleRate = b.readUInt32LE(body + 4);
      bits = b.readUInt16LE(body + 14);
    } else if (id === 'data') {
      const frames = Math.floor(size / (channels * (bits / 8)));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < channels; c++) {
          const off = body + (i * channels + c) * (bits / 8);
          if (fmt === 3 && bits === 32) s += b.readFloatLE(off);
          else if (bits === 16) s += b.readInt16LE(off) / 32768;
          else throw new Error(`unsupported wav format ${fmt}/${bits} bit`);
        }
        out[i] = s / channels;
      }
      return { samples: out, sampleRate };
    }
    pos = body + size + (size % 2);
  }
  throw new Error(`${path} has no data chunk`);
}

for (const path of process.argv.slice(2)) {
  const { samples, sampleRate } = readWav(path);
  let text = '';
  // unsure characters print in lower case
  const d = new CwDecoder(sampleRate, { onText: (s, c) => (text += c < 0.6 ? s.toLowerCase() : s) });
  const tones = new Set<number>();
  for (let i = 0; i < samples.length; i += 128) {
    d.process(samples.subarray(i, i + 128));
    const t = d.stats.tone;
    if (t !== null) tones.add(Math.round(t / 10) * 10);
  }
  const s = d.stats;
  console.log(`== ${basename(path)}  ${(samples.length / sampleRate).toFixed(1)} s  ${sampleRate} Hz`);
  console.log(`   tone ${s.tone === null ? 'none' : Math.round(s.tone) + ' Hz'}  seen ${[...tones].join(', ') || 'none'}  speed ${Math.round(s.wpm)} wpm`);
  console.log(`   ${text.trim() || '(nothing decoded)'}`);
}
