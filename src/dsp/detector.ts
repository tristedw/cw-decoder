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
    out: (mag: number, lo: number, hi: number, near: number, avoid: number, stepRe: number, stepIm: number) => void,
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
      out(mag(a, n), mag(b, n), mag(c, n), Math.max(mag(d, n), mag(e, n)), this.avoidHz === null ? 0 : mag(f, n), stepRe, stepIm);
    }
  }
}

function mag(c: Channel, n: number) {
  const mi = c.sumI / n;
  const mq = c.sumQ / n;
  return 2 * Math.sqrt(mi * mi + mq * mq);
}
