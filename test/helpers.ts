import { CwDecoder } from '../src/decode/decoder';

export function decode(audio: Float32Array, sampleRate = 48000, tone?: number): string {
  let out = '';
  const d = new CwDecoder(sampleRate, { onText: (s) => (out += s) });
  if (tone) d.setTone(tone);
  for (let i = 0; i < audio.length; i += 128) d.process(audio.subarray(i, i + 128));
  return out;
}

export function clean(s: string): string {
  return s.toUpperCase().replace(/\s+/g, ' ').trim();
}

// character error rate, edit distance over reference length
export function cer(got: string, want: string): number {
  const a = clean(got);
  const b = clean(want);
  const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length] / Math.max(1, b.length);
}
