const MAX_LEN = 64;
// how far either side of the tone the reference channels sit
export const SIDE_HZ = 200;

class Channel {
  // oscillator as a unit phasor rotated a step each sample, much cheaper
  // than cos and sin per sample with several decoders running
  c = 1;
  s = 0;
  stepC = 1;
  stepS = 0;
  accI = 0;
  accQ = 0;
  ringI = new Float64Array(MAX_LEN);
  ringQ = new Float64Array(MAX_LEN);
  sumI = 0;
  sumQ = 0;

  reset() {
    this.ringI.fill(0);
    this.ringQ.fill(0);
    this.sumI = 0;
    this.sumQ = 0;
    this.accI = 0;
    this.accQ = 0;
  }
}

// Mixes the input down to baseband at the tone frequency and runs a boxcar
// over I and Q. Puts out one magnitude per ~2 ms frame, in input amplitude
// units. The boxcar length sets the bandwidth, longer is narrower.
//
// Does the same at SIDE_HZ either side of the tone. CW is narrow so those
// stay at the noise floor while the tone keys. Clicks, taps and other
// broadband junk light up all three at once, which is how they get told apart.
//
// Two more channels sit right next to the tone, at the boxcar's first null.
// Our own signal falls in their null, so they only light up for a different
// station close by. When one of them is louder than the tone, what the tone
// channel hears is that station leaking in.
// phase lock loop gains per 2 ms frame, about a 5 Hz loop
const PLL_K1 = 0.06;
const PLL_K2 = 0.0012;
const PLL_MAX_HZ = 20;
// strongest recent frame fades over about 2 s, frames past this share of
// it count as marks for the loop
const PLL_REF_DECAY = 0.999;
const PLL_STRONG = 0.3;
// how fast the lock figure moves and where it starts to count
const PLL_LOCK_RATE = 0.02;
const PLL_LOCK_LOW = 0.7;
const PLL_SLIP_RAD = 1;
const PLL_SLIP_DECAY = 0.8;
// mean of 2 max(0, N) over mean of a Rayleigh, same noise per component
const COHERENT_NOISE = 2 / Math.sqrt(2 * Math.PI) / Math.sqrt(Math.PI / 2);

export class ToneDetector {
  readonly hop: number;
  readonly frameMs: number;

  // tone, far side low, far side high, near low, near high, avoid
  private ch = [new Channel(), new Channel(), new Channel(), new Channel(), new Channel(), new Channel()];
  private hz = 600;
  private avoidHz: number | null = null;
  private count = 0;
  private head = 0;
  private len = 8;
  private sinceResum = 0;
  // tone channel output one frame back, for the phase step
  private prevI = 0;
  private prevQ = 0;
  // phase lock on the station's carrier, see coherentMag
  coherent = true;
  private th = 0;
  private om = 0;
  private pRef = 0;
  private lock = 0;
  private lockShare = 0;

  // noise comes out of the locked output lower than out of a magnitude,
  // 0.8 against 1.25 per component, so a noise figure made for magnitudes
  // gets scaled by this
  get noiseFactor() {
    return 1 - this.lockShare * (1 - COHERENT_NOISE);
  }

  // same for noise power, a quarter of a magnitude's once locked
  get noisePowFactor() {
    return 1 - this.lockShare * 0.75;
  }

  constructor(
    private sampleRate: number,
    hz = 600,
  ) {
    this.hop = Math.max(1, Math.round(sampleRate * 0.002));
    this.frameMs = (this.hop * 1000) / sampleRate;
    this.setFreq(hz);
  }

  // distance to the boxcar's first null, kept to a sensible range
  get nearHz() {
    const secs = (this.len * this.hop) / this.sampleRate;
    return Math.min(90, Math.max(35, 1 / secs));
  }

  setFreq(hz: number) {
    // moving the tone moves where the station sits in baseband, keep the
    // phase lock's idea of its frequency with it
    this.om += (2 * Math.PI * (this.hz - hz) * this.hop) / this.sampleRate;
    this.hz = hz;
    const k = (2 * Math.PI) / this.sampleRate;
    const near = this.nearHz;
    const ws = [
      k * hz,
      k * Math.max(50, hz - SIDE_HZ),
      k * (hz + SIDE_HZ),
      k * Math.max(50, hz - near),
      k * (hz + near),
      k * (this.avoidHz ?? hz),
    ];
    this.ch.forEach((c, i) => {
      c.stepC = Math.cos(ws[i]);
      c.stepS = Math.sin(ws[i]);
    });
  }

  // a station close by to keep out, usually the one just followed. its
  // channel sits right on it, so anything it is louder on is its leak
  setAvoid(hz: number | null) {
    this.avoidHz = hz;
    this.setFreq(this.hz);
  }

  // how much of a station on the avoid frequency gets through the tone
  // channel's boxcar, 0 to 1. a short boxcar is wide and lets a lot in
  get avoidLeak() {
    if (this.avoidHz === null) return 0;
    const x = Math.PI * Math.abs(this.avoidHz - this.hz) * ((this.len * this.hop) / this.sampleRate);
    return x < 1e-6 ? 1 : Math.abs(Math.sin(x) / x);
  }

  get length() {
    return this.len;
  }

  setLength(frames: number) {
    const n = Math.min(MAX_LEN - 1, Math.max(1, Math.round(frames)));
    if (n === this.len) return;
    this.len = n;
    this.resum();
    this.setFreq(this.hz);
  }

  reset() {
    for (const c of this.ch) c.reset();
    this.count = 0;
    this.prevI = 0;
    this.prevQ = 0;
    this.th = 0;
    this.om = 0;
    this.pRef = 0;
    this.lock = 0;
    this.lockShare = 0;
  }

  // A transmitter's carrier keeps its phase from one mark to the next, so
  // once that phase is known only the part of the output lined up with it is
  // signal. Taking just that part instead of the full magnitude halves the
  // noise and gets rid of the bias a magnitude has down near the noise,
  // worth a few dB on weak signals. A second order loop follows the phase
  // and any slow drift, only learning from frames strong enough to be
  // marks, and coasting through the gaps. Until it has locked the plain
  // magnitude is used, blended over as the lock firms up, so the first
  // marks of a new station are not lost waiting for it.
  private coherentMag(zi: number, zq: number, magnitude: number) {
    this.th += this.om;
    if (this.th > Math.PI) this.th -= 2 * Math.PI;
    else if (this.th < -Math.PI) this.th += 2 * Math.PI;
    const c = Math.cos(this.th);
    const s = Math.sin(this.th);
    const ri = zi * c + zq * s;
    const rq = zq * c - zi * s;
    const p = zi * zi + zq * zq;
    this.pRef = Math.max(p, this.pRef * PLL_REF_DECAY);
    const w = this.pRef > 0 ? Math.min(1, p / (PLL_STRONG * this.pRef)) ** 2 : 0;
    if (w > 0.01) {
      const err = Math.atan2(rq, ri);
      this.th += PLL_K1 * w * err;
      this.om += PLL_K2 * w * err;
      const lim = (2 * Math.PI * PLL_MAX_HZ * this.hop) / this.sampleRate;
      this.om = Math.max(-lim, Math.min(lim, this.om));
      this.lock += (Math.cos(err) - this.lock) * PLL_LOCK_RATE * w;
      // a strong frame way off the locked phase is a new station or a jump
      // in phase, let go quickly rather than suppress its marks
      if (w > 0.3 && Math.abs(err) > PLL_SLIP_RAD) this.lock *= PLL_SLIP_DECAY;
    }
    const q = Math.max(0, (this.lock - PLL_LOCK_LOW) / (1 - PLL_LOCK_LOW));
    this.lockShare = q;
    return q * 2 * Math.max(0, ri) + (1 - q) * magnitude;
  }

  private resum() {
    for (const c of this.ch) {
      let si = 0;
      let sq = 0;
      for (let k = 0; k < this.len; k++) {
        const idx = (this.head - k + MAX_LEN) % MAX_LEN;
        si += c.ringI[idx];
        sq += c.ringQ[idx];
      }
      c.sumI = si;
      c.sumQ = sq;
    }
    this.sinceResum = 0;
  }

  // out gets the tone magnitude, the two far side magnitudes, the louder of
  // the two near ones and the avoid channel, 0 when nothing is being avoided.
  // stepRe and stepIm are the tone output times the last one conjugated. its
  // angle is how far the phase turned in one frame, which gives how far off
  // the tone the station really is, to a few Hz over one mark
  process(
    x: Float32Array,
    out: (mag: number, lo: number, hi: number, near: number, avoid: number, stepRe: number, stepIm: number, raw: number) => void,
  ) {
    const [a, b, c, d, e, f] = this.ch;
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      for (const ch of this.ch) {
        ch.accI += v * ch.c;
        ch.accQ -= v * ch.s;
        const nc = ch.c * ch.stepC - ch.s * ch.stepS;
        ch.s = ch.s * ch.stepC + ch.c * ch.stepS;
        ch.c = nc;
      }
      if (++this.count < this.hop) continue;
      this.count = 0;
      // pull the phasors back to unit length so rounding never builds up
      for (const ch of this.ch) {
        const g = 1.5 - 0.5 * (ch.c * ch.c + ch.s * ch.s);
        ch.c *= g;
        ch.s *= g;
      }

      this.head = (this.head + 1) % MAX_LEN;
      const old = (this.head - this.len + MAX_LEN) % MAX_LEN;
      for (const ch of this.ch) {
        const vi = ch.accI / this.hop;
        const vq = ch.accQ / this.hop;
        ch.accI = 0;
        ch.accQ = 0;
        ch.sumI += vi - ch.ringI[old];
        ch.sumQ += vq - ch.ringQ[old];
        ch.ringI[this.head] = vi;
        ch.ringQ[this.head] = vq;
      }
      if (++this.sinceResum > 4096) this.resum();

      const n = this.len;
      const zi = a.sumI / n;
      const zq = a.sumQ / n;
      const stepRe = zi * this.prevI + zq * this.prevQ;
      const stepIm = zq * this.prevI - zi * this.prevQ;
      this.prevI = zi;
      this.prevQ = zq;
      const m = mag(a, n);
      const tone = this.coherent ? this.coherentMag(zi, zq, m) : m;
      out(tone, mag(b, n), mag(c, n), Math.max(mag(d, n), mag(e, n)), this.avoidHz === null ? 0 : mag(f, n), stepRe, stepIm, m);
    }
  }
}

function mag(c: Channel, n: number) {
  const mi = c.sumI / n;
  const mq = c.sumQ / n;
  return 2 * Math.sqrt(mi * mi + mq * mq);
}
