// Finds a station's speed from a stretch of recorded audio by trying a run
// of speeds and keeping the one its keying fits best.
//
// Learning a speed live uses a short filter so fast code still separates,
// but down in the noise that short filter lets through a lot of blips and
// the speed comes out wrong, usually far too fast. Here the audio gets
// smoothed with a filter sized for each speed in turn. Too short a filter
// and noise chops everything up, too long and the gaps close. At the right
// speed the marks fall into clean dits and dahs and the gaps into one and
// three units, and that is the one picked.
//
// The audio is mixed down to baseband once in 2 ms frames, every speed then
// only costs a moving sum over the frames, cheap enough to run on the audio
// thread.

const FRAME_S = 0.002;
// dit lengths tried, about 50 down to 5 wpm
const MIN_DIT = 24;
const MAX_DIT = 240;
const STEP = 1.2;
const FILTER_UNITS = 0.55;
const MARK_SLACK = Math.log(1.35);
const GAP_SLACK = Math.log(1.6);
const MAX_DAH_RATIO = 4.5;
const MIN_MARKS = 8;
// top of the envelope over its lower part, past what noise alone makes
const MIN_SPREAD = 3.4;

export type SpeedFit = { dit: number; dah: number; gap: number; unit: number; score: number; marks: number };

function median(a: number[]) {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function twoMeans(logs: number[]): [number, number] | null {
  if (logs.length < 4) return null;
  let a = logs[0];
  let b = logs[logs.length - 1];
  if (b - a < Math.log(1.6)) return null;
  for (let it = 0; it < 10; it++) {
    const mid = (a + b) / 2;
    const lo = logs.filter((l) => l < mid);
    const hi = logs.filter((l) => l >= mid);
    if (!lo.length || !hi.length) return null;
    a = median(lo);
    b = median(hi);
  }
  return [a, b];
}

function quantile(v: Float32Array, q: number) {
  const s = Float32Array.from(v).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

// baseband frames, I and Q interleaved
export function mixDown(x: Float32Array, sampleRate: number, hz: number): Float32Array {
  const hop = Math.max(1, Math.round(sampleRate * FRAME_S));
  const n = Math.floor(x.length / hop);
  const out = new Float32Array(n * 2);
  const w = (2 * Math.PI * hz) / sampleRate;
  const sc = Math.cos(w);
  const ss = Math.sin(w);
  let c = 1;
  let s = 0;
  for (let f = 0; f < n; f++) {
    let i = 0;
    let q = 0;
    for (let k = 0; k < hop; k++) {
      const v = x[f * hop + k];
      i += v * c;
      q -= v * s;
      const nc = c * sc - s * ss;
      s = s * sc + c * ss;
      c = nc;
    }
    const g = 1.5 - 0.5 * (c * c + s * s);
    c *= g;
    s *= g;
    out[2 * f] = i;
    out[2 * f + 1] = q;
  }
  return out;
}

// envelope through a boxcar len frames long
export function envelope(iq: Float32Array, len: number): Float32Array {
  const n = iq.length / 2;
  const out = new Float32Array(n);
  let si = 0;
  let sq = 0;
  for (let f = 0; f < n; f++) {
    si += iq[2 * f];
    sq += iq[2 * f + 1];
    if (f >= len) {
      si -= iq[2 * (f - len)];
      sq -= iq[2 * (f - len) + 1];
    }
    out[f] = Math.sqrt(si * si + sq * sq);
  }
  return out;
}

// key up and down runs, in ms, from a fixed threshold with a little
// hysteresis and anything shorter than minMs merged into its neighbours
export function runs(env: Float32Array, minMs: number) {
  const noise = quantile(env, 0.3);
  const top = quantile(env, 0.95);
  // noise alone gets to about 3 times, keying stands further out than that
  if (top < noise * MIN_SPREAD) return null;
  const on = noise + (top - noise) * 0.5;
  const off = noise + (top - noise) * 0.4;
  const minRun = Math.max(1, Math.round(minMs / (FRAME_S * 1000)));
  const out: { on: boolean; ms: number }[] = [];
  let key = false;
  let run = 0;
  let pending = 0;
  for (let i = 0; i < env.length; i++) {
    const want: boolean = key ? env[i] > off : env[i] > on;
    run++;
    if (want !== key) {
      if (++pending >= minRun) {
        out.push({ on: key, ms: (run - pending) * FRAME_S * 1000 });
        key = want;
        run = pending;
        pending = 0;
      }
    } else pending = 0;
  }
  // the first and last runs are cut off by the ends of the audio
  return out.slice(1);
}

// how well runs fit one station's timing at its own best dit and dah
function judge(r: { on: boolean; ms: number }[], expect: number): SpeedFit | null {
  const marks = r.filter((x) => x.on).map((x) => x.ms);
  if (marks.length < MIN_MARKS) return null;
  const sub = twoMeans(marks.map(Math.log).sort((a, b) => a - b));
  if (!sub) return null;
  const ratio = sub[1] - sub[0];
  if (ratio < Math.log(2) || ratio > Math.log(MAX_DAH_RATIO)) return null;
  const dit = Math.exp(sub[0]);
  const dah = Math.exp(sub[1]);
  // the filter only suits speeds near the one it was sized for
    let ok = 0;
  for (const m of marks) if (Math.min(Math.abs(Math.log(m / dit)), Math.abs(Math.log(m / dah))) < MARK_SLACK) ok++;
  const gaps = r.filter((x) => !x.on).map((x) => x.ms);
  const inside = gaps.filter((g) => g < 2 * dit);
  const gap = inside.length >= 3 ? median(inside) : dit;
  // marks come out a little short and gaps a little long by however far the
  // threshold sits up the edges, the two together give the real unit
  const unit = (dit + gap) / 2;
  if (Math.abs(Math.log(unit / expect)) > Math.log(1.8)) return null;
  let gok = 0;
  for (const g of gaps) {
    const u = g / unit;
    if (u > 5) gok++;
    else if (Math.min(Math.abs(Math.log(u)), Math.abs(Math.log(u / 3))) < GAP_SLACK) gok++;
  }
  const fit = (ok / marks.length) * (gok / Math.max(1, gaps.length));
  const amount = Math.min(1, marks.length / 24);
  // a filter sized right for the speed it finds is the most believable
  const match = Math.exp(-Math.abs(Math.log(unit / expect)));
  return { dit, dah, gap, unit, score: fit * (0.6 + 0.4 * amount) * (0.7 + 0.3 * match), marks: marks.length };
}

// how strong the station's marks are in the audio, in the same units the
// tone detector puts out, for a boxcar len frames of 2 ms long
export function markLevel(x: Float32Array, sampleRate: number, hz: number, len: number): number {
  const hop = Math.max(1, Math.round(sampleRate * FRAME_S));
  const env = envelope(mixDown(x, sampleRate, hz), Math.max(1, Math.round(len)));
  if (!env.length) return 0;
  return (2 * quantile(env, 0.95)) / (Math.max(1, Math.round(len)) * hop);
}

export function searchSpeed(x: Float32Array, sampleRate: number, hz: number): SpeedFit | null {
  const iq = mixDown(x, sampleRate, hz);
  let best: SpeedFit | null = null;
  for (let d = MIN_DIT; d <= MAX_DIT; d *= STEP) {
    const len = Math.max(1, Math.round((d * FILTER_UNITS) / (FRAME_S * 1000)));
    const r = runs(envelope(iq, len), d * 0.4);
    if (!r) continue;
    const fit = judge(r, d);
    if (fit && (!best || fit.score > best.score)) best = fit;
  }
  return best;
}
