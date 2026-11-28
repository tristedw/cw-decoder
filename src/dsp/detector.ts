const MAX_LEN = 64;
// how far either side of the tone the reference channels sit
export const SIDE_HZ = 200;

class Channel {
  w = 0;
  phase = 0;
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
export class ToneDetector {
  readonly hop: number;
  readonly frameMs: number;

  private ch = [new Channel(), new Channel(), new Channel()];
  private count = 0;
  private head = 0;
  private len = 8;
  private sinceResum = 0;

  constructor(
    private sampleRate: number,
    hz = 600,
  ) {
    this.hop = Math.max(1, Math.round(sampleRate * 0.002));
    this.frameMs = (this.hop * 1000) / sampleRate;
    this.setFreq(hz);
  }

  setFreq(hz: number) {
    const k = (2 * Math.PI) / this.sampleRate;
    this.ch[0].w = k * hz;
    this.ch[1].w = k * Math.max(50, hz - SIDE_HZ);
    this.ch[2].w = k * (hz + SIDE_HZ);
  }

  get length() {
    return this.len;
  }

  setLength(frames: number) {
    const n = Math.min(MAX_LEN - 1, Math.max(1, Math.round(frames)));
    if (n === this.len) return;
    this.len = n;
    this.resum();
  }

  reset() {
    for (const c of this.ch) c.reset();
    this.count = 0;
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

  // out gets the tone magnitude and the two side magnitudes
  process(x: Float32Array, out: (mag: number, lo: number, hi: number) => void) {
    const TWO_PI = 2 * Math.PI;
    const [a, b, c] = this.ch;
    for (let i = 0; i < x.length; i++) {
      const s = x[i];
      for (const ch of this.ch) {
        ch.accI += s * Math.cos(ch.phase);
        ch.accQ -= s * Math.sin(ch.phase);
        ch.phase += ch.w;
        if (ch.phase > TWO_PI) ch.phase -= TWO_PI;
      }
      if (++this.count < this.hop) continue;
      this.count = 0;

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
      out(mag(a, n), mag(b, n), mag(c, n));
    }
  }
}

function mag(c: Channel, n: number) {
  const mi = c.sumI / n;
  const mq = c.sumQ / n;
  return 2 * Math.sqrt(mi * mi + mq * mq);
}
