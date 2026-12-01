import { FFT } from './fft';

const LOCK_SNR_DB = 10;
// leaving a station takes more than finding one, so a fade on the station
// being copied does not hand it to a noise bump
const SWITCH_SNR_DB = 12;
const SWITCH_RATIO = 4; // a new peak has to be 6 dB over the current one
const SWITCH_FRAMES = 4;
// bands only a voice reaches, and how far over normal counts as one
const VOICE_LOW: [number, number] = [100, 280];
const VOICE_HIGH: [number, number] = [2000, 3800];
const VOICE_RATIO = 10 ** (9 / 10);
const VOICE_RISE = 0.01;
const VOICE_VS_TONE = 10 ** (-30 / 10);
const VOICE_HOLD_FRAMES = 6;
const VOICE_MIN_FRAMES = 2; // and stay there for about a third of a second
const SMOOTH = 0.3;
const NOISE_CAL = 1.07;
// noise is measured this far either side of a tone, mic audio is far from
// flat so the band wide median is no good near the low end
const LOCAL_HZ = 200;
// and skipping this close in, so the signal itself does not count
const LOCAL_SKIP_HZ = 40;
// a peak has to be this far over the local noise to count as a station
const PEAK_SNR_DB = 15;
// and this far from any stronger peak, closer is that station's keying skirt
const PEAK_SPACING_HZ = 80;
// frames of raw bin power kept to tell keyed signals from steady carriers
const HISTORY = 36;
// a keyed signal swings at least this much between its loud and quiet frames.
// a steady carrier or birdie barely moves
const MIN_SWING_DB = 8;
// keyed CW drops to the noise floor between elements, its quiet frames sit
// near the floor. a carrier never does, even one wobbling from the mic path
const MAX_QUIET_DB = 2;
// a carrier wobbling through the mic path still swings less than this
const CARRIER_SWING_DB = 20;
// frames a locked tone can look like a steady carrier before it is dropped
const CARRIER_FRAMES = 24;

// Finds the CW tone in the audio and holds onto it. Works on ~85 ms FFT
// frames with the bin powers smoothed over a few frames, since CW is only
// key down about half the time.
export class ToneFinder {
  readonly binHz: number;
  tone: number | null = null;
  auto = true;
  snrDb = 0;
  // every keyed signal seen on the last frame, strongest first
  peaks: { hz: number; snrDb: number }[] = [];
  // white noise variance that would give the noise floor seen near the tone
  noiseVar = 0;

  private n: number;
  private fft: FFT;
  private win: Float64Array;
  private buf: Float32Array;
  private pos = 0;
  private re: Float64Array;
  private im: Float64Array;
  private avg: Float64Array;
  private scratch: Float64Array;
  private lo: number;
  private hi: number;
  private calcLo: number;
  private calcHi: number;
  private lockCount = 0;
  private switchCount = 0;
  private switchBin = -1;
  private hist: Float32Array;
  private histPos = 0;
  private histFill = 0;
  private carrierCount = 0;
  private sortBuf = new Float32Array(HISTORY);
  private noiseMedian = 0;
  private localBuf = new Float64Array(64);
  // someone talking near the mic, see voiceCheck
  voice = false;
  private voiceHold = 0;
  private lowRun = 0;
  private highRun = 0;
  private lowFloor = 0;
  private highFloor = 0;
  private lowK: [number, number];
  private highK: [number, number];

  constructor(sampleRate: number, minHz = 300, maxHz = 1200) {
    let n = 1024;
    while (n < sampleRate * 0.08) n <<= 1;
    this.n = n;
    this.binHz = sampleRate / n;
    this.fft = new FFT(n);
    this.win = new Float64Array(n);
    for (let i = 0; i < n; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    this.buf = new Float32Array(n);
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.avg = new Float64Array(n / 2);
    this.lo = Math.max(2, Math.floor(minHz / this.binHz));
    this.hi = Math.min(n / 2 - 3, Math.ceil(maxHz / this.binHz));
    // manual tuning can go a bit wider than the auto search
    this.calcLo = Math.max(2, Math.floor(150 / this.binHz));
    this.calcHi = Math.min(n / 2 - 3, Math.ceil(1500 / this.binHz));
    this.scratch = new Float64Array(this.hi - this.lo + 1);
    this.hist = new Float32Array((n / 2) * HISTORY);
    const bin = (hz: number) => Math.min(n / 2 - 1, Math.round(hz / this.binHz));
    this.lowK = [bin(VOICE_LOW[0]), bin(VOICE_LOW[1])];
    this.highK = [bin(VOICE_HIGH[0]), bin(VOICE_HIGH[1])];
  }

  reset() {
    this.avg.fill(0);
    this.hist.fill(0);
    this.histPos = 0;
    this.histFill = 0;
    this.carrierCount = 0;
    this.pos = 0;
    this.lockCount = 0;
    this.switchCount = 0;
    this.snrDb = 0;
    this.noiseVar = 0;
    this.peaks = [];
    this.voice = false;
    this.voiceHold = 0;
    this.lowRun = 0;
    this.highRun = 0;
    if (this.auto) this.tone = null;
  }

  setManual(hz: number) {
    this.auto = false;
    this.tone = Math.min(this.calcHi - 1, Math.max(this.calcLo + 1, hz / this.binHz)) * this.binHz;
  }

  setAuto() {
    this.auto = true;
    this.tone = null;
    this.lockCount = 0;
  }

  // true when the tone jumped to a different signal
  push(x: Float32Array): boolean {
    let jumped = false;
    for (let i = 0; i < x.length; i++) {
      this.buf[this.pos++] = x[i];
      if (this.pos === this.n) {
        this.pos = 0;
        if (this.analyze()) jumped = true;
      }
    }
    return jumped;
  }

  private analyze(): boolean {
    const { re, im, buf, win, avg } = this;
    for (let i = 0; i < this.n; i++) {
      re[i] = buf[i] * win[i];
      im[i] = 0;
    }
    this.fft.transform(re, im);
    this.voiceCheck();
    for (let k = this.calcLo - 1; k <= this.calcHi + 1; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      avg[k] += (p - avg[k]) * SMOOTH;
      this.hist[k * HISTORY + this.histPos] = p;
    }
    this.histPos = (this.histPos + 1) % HISTORY;
    if (this.histFill < HISTORY) this.histFill++;

    for (let k = this.lo; k <= this.hi; k++) this.scratch[k - this.lo] = avg[k];
    this.scratch.sort();
    this.noiseMedian = this.scratch[this.scratch.length >> 1];

    // every keyed station on the band for the skimmer, strongest first.
    // measured against the noise right around each one
    const found: { k: number; snr: number }[] = [];
    for (let k = this.lo; k <= this.hi; k++) {
      if (avg[k] < avg[k - 1] || avg[k] < avg[k + 1] || avg[k] < avg[k - 2] || avg[k] < avg[k + 2]) continue;
      const snr = 10 * Math.log10(Math.max(avg[k], 1e-30) / (this.localNoise(k) + 1e-30));
      if (snr < PEAK_SNR_DB) continue;
      if (this.measure(k) !== 'keyed') continue;
      found.push({ k, snr });
    }
    found.sort((p, q) => avg[q.k] - avg[p.k]);
    const kept: typeof found = [];
    const spacing = PEAK_SPACING_HZ / this.binHz;
    for (const f of found) if (kept.every((o) => Math.abs(o.k - f.k) >= spacing)) kept.push(f);
    this.peaks = kept.map((f) => ({ hz: this.interp(f.k), snrDb: f.snr }));
    let best = -1;
    for (let k = this.lo; k <= this.hi; k++) {
      if (best >= 0 && avg[k] <= avg[best]) continue;
      if (avg[k] < avg[k - 1] || avg[k] < avg[k + 1]) continue;
      if (this.measure(k) !== 'keyed') continue;
      best = k;
    }

    const noise = this.noiseMedian;
    if (!(noise > 0)) return false;
    // squelch reference: noise right around the tone being followed, or the
    // whole band before anything is locked. hann window power gain is
    // 0.375 n, NOISE_CAL corrects median vs mean
    const ref = this.tone === null ? noise : this.localNoise(Math.round(this.tone / this.binHz));
    this.noiseVar = (ref * NOISE_CAL) / (0.375 * this.n);

    const db = (p: number) => 10 * Math.log10(Math.max(p, 1e-30) / noise);
    const peakDb = best >= 0 ? db(avg[best]) : 0;

    if (this.tone === null) {
      this.snrDb = peakDb;
      if (best >= 0 && peakDb > LOCK_SNR_DB && !this.voice) {
        if (++this.lockCount >= 2) {
          this.tone = this.interp(best);
          this.lockCount = 0;
          return true;
        }
      } else {
        this.lockCount = 0;
      }
      return false;
    }

    const cur = Math.round(this.tone / this.binHz);
    const curPow = Math.max(avg[cur - 1], avg[cur], avg[cur + 1]);
    this.snrDb = db(curPow);
    if (!this.auto) return false;

    // locked onto something that stopped keying and just sits there, a
    // carrier or birdie. let go and look again
    if (this.snrDb > LOCK_SNR_DB && this.measure(cur) === 'carrier') {
      if (++this.carrierCount >= CARRIER_FRAMES) {
        this.carrierCount = 0;
        this.tone = null;
        this.lockCount = 0;
        return true;
      }
    } else {
      this.carrierCount = 0;
    }

    if (best < 0) {
      this.switchCount = 0;
      return false;
    }
    // the same station drifting or being tuned slowly. kept to one bin so it
    // does not slide over onto a caller sitting 30 Hz away
    if (Math.abs(best - cur) <= 1) {
      this.tone += (this.interp(best) - this.tone) * 0.25;
      this.switchCount = 0;
      return false;
    }

    if (peakDb > SWITCH_SNR_DB && avg[best] > curPow * SWITCH_RATIO && !this.voice) {
      if (Math.abs(best - this.switchBin) <= 1) this.switchCount++;
      else {
        this.switchBin = best;
        this.switchCount = 1;
      }
      if (this.switchCount >= SWITCH_FRAMES) {
        this.tone = this.interp(best);
        this.switchCount = 0;
        return true;
      }
    } else {
      this.switchCount = 0;
    }
    return false;
  }

  // Talking in the room comes through the mic as a pitch down at 100 to 300
  // Hz and hiss up at 2 to 4 kHz, both places CW from the radio does not go.
  // Either band jumping well over its usual level means a voice, and nothing
  // heard meanwhile should be trusted as CW. Clicks and bumps trip it too,
  // which is no loss.
  private voiceCheck() {
    const band = ([a, b]: [number, number]) => {
      let p = 0;
      for (let k = a; k <= b; k++) p += this.re[k] * this.re[k] + this.im[k] * this.im[k];
      return p / (b - a + 1);
    };
    const low = band(this.lowK);
    const high = band(this.highK);
    // a keyed note splashes a little energy everywhere as it switches. a
    // voice puts real power out there, not 30 dB down on the loudest tone
    let top = 0;
    for (let k = this.lo; k <= this.hi; k++) top = Math.max(top, this.re[k] * this.re[k] + this.im[k] * this.im[k]);
    const real = (p: number, [a, b]: [number, number]) => p * (b - a + 1) > top * VOICE_VS_TONE;
    const over = (p: number, floor: number, k: [number, number]) => floor > 0 && p > floor * VOICE_RATIO && real(p, k);
    // a voice holds up for a few frames. a bump, click or one loud bit of
    // room noise is gone in one, so that alone never counts
    this.lowRun = over(low, this.lowFloor, this.lowK) ? this.lowRun + 1 : 0;
    this.highRun = over(high, this.highFloor, this.highK) ? this.highRun + 1 : 0;
    const hit = this.lowRun >= VOICE_MIN_FRAMES || this.highRun >= VOICE_MIN_FRAMES;
    // floors drop straight away and creep up slowly, so a voice does not
    // become the new normal over a few words
    const track = (floor: number, p: number) => (floor <= 0 || p < floor ? p : floor + (p - floor) * VOICE_RISE);
    this.lowFloor = track(this.lowFloor, low);
    this.highFloor = track(this.highFloor, high);
    if (hit) this.voiceHold = VOICE_HOLD_FRAMES;
    else if (this.voiceHold > 0) this.voiceHold--;
    this.voice = this.voiceHold > 0;
  }

  // median smoothed power either side of bin k, skipping the signal itself
  private localNoise(k: number): number {
    const span = Math.round(LOCAL_HZ / this.binHz);
    const skip = Math.round(LOCAL_SKIP_HZ / this.binHz);
    let n = 0;
    for (let b = k - span; b <= k + span; b++) {
      if (Math.abs(b - k) <= skip || b < this.calcLo || b > this.calcHi) continue;
      if (n < this.localBuf.length) this.localBuf[n++] = this.avg[b];
    }
    if (!n) return this.noiseMedian;
    const v = this.localBuf.subarray(0, n).sort();
    return v[n >> 1];
  }

  // keyed: goes on and off like CW, loud frames well over quiet ones and
  // quiet frames down near the noise floor. carrier: never gets near the
  // floor and barely swings, a birdie or a steady tone in the room. checks
  // the neighbours too since the tone can sit between bins
  private measure(k: number): 'keyed' | 'carrier' | 'unsure' {
    if (this.histFill < 12) return 'unsure';
    const n = this.histFill;
    const floor = this.noiseMedian + 1e-30;
    let bestSwing = 0;
    let bestQuiet = Infinity;
    for (const b of [k - 1, k, k + 1]) {
      for (let i = 0; i < n; i++) this.sortBuf[i] = this.hist[b * HISTORY + i];
      const v = this.sortBuf.subarray(0, n).sort();
      const lo = v[Math.floor(n * 0.05)] + 1e-30;
      const hi = v[Math.floor(n * 0.9)] + 1e-30;
      const swing = 10 * Math.log10(hi / lo);
      const quiet = 10 * Math.log10(lo / floor);
      if (swing >= MIN_SWING_DB && quiet <= MAX_QUIET_DB) return 'keyed';
      bestSwing = Math.max(bestSwing, swing);
      bestQuiet = Math.min(bestQuiet, quiet);
    }
    return bestQuiet > MAX_QUIET_DB && bestSwing < CARRIER_SWING_DB ? 'carrier' : 'unsure';
  }

  // parabolic fit on log power for sub bin accuracy
  private interp(k: number): number {
    const a = Math.log(this.avg[k - 1] + 1e-30);
    const b = Math.log(this.avg[k] + 1e-30);
    const c = Math.log(this.avg[k + 1] + 1e-30);
    const d = a - 2 * b + c;
    const s = d === 0 ? 0 : (0.5 * (a - c)) / d;
    return (k + Math.max(-0.5, Math.min(0.5, s))) * this.binHz;
  }
}
