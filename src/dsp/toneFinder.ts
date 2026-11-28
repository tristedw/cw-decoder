import { FFT } from './fft';

const LOCK_SNR_DB = 12;
const SWITCH_RATIO = 4; // a new peak has to be 6 dB over the current one
const SWITCH_FRAMES = 6; // and stay there for about half a second
const SMOOTH = 0.3;
const NOISE_CAL = 1.07;

// Finds the CW tone in the audio and holds onto it. Works on ~85 ms FFT
// frames with the bin powers smoothed over a few frames, since CW is only
// key down about half the time.
export class ToneFinder {
  readonly binHz: number;
  tone: number | null = null;
  auto = true;
  snrDb = 0;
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
  }

  reset() {
    this.avg.fill(0);
    this.pos = 0;
    this.lockCount = 0;
    this.switchCount = 0;
    this.snrDb = 0;
    this.noiseVar = 0;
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
    for (let k = this.calcLo - 1; k <= this.calcHi + 1; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      avg[k] += (p - avg[k]) * SMOOTH;
    }

    let best = this.lo;
    for (let k = this.lo + 1; k <= this.hi; k++) if (avg[k] > avg[best]) best = k;

    for (let k = this.lo; k <= this.hi; k++) this.scratch[k - this.lo] = avg[k];
    this.scratch.sort();
    const noise = this.scratch[this.scratch.length >> 1];
    if (!(noise > 0)) return false;
    // hann window power gain is 0.375 n, NOISE_CAL corrects median vs mean
    this.noiseVar = (noise * NOISE_CAL) / (0.375 * this.n);

    const db = (p: number) => 10 * Math.log10(Math.max(p, 1e-30) / noise);
    const peakDb = db(avg[best]);

    if (this.tone === null) {
      this.snrDb = peakDb;
      if (peakDb > LOCK_SNR_DB) {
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

    if (Math.abs(best - cur) <= 2) {
      this.tone += (this.interp(best) - this.tone) * 0.25;
      this.switchCount = 0;
      return false;
    }

    if (peakDb > LOCK_SNR_DB && avg[best] > curPow * SWITCH_RATIO) {
      if (Math.abs(best - this.switchBin) <= 2) this.switchCount++;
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
