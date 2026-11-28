import { ToneFinder } from '../dsp/toneFinder';
import { ToneDetector } from '../dsp/detector';
import { Slicer } from '../dsp/slicer';
import { MorseTimer } from './timing';

// audio kept from before the tone locks, so the start of the signal is there
const PREROLL_S = 2.5;
// give up on learning a speed after this long and start the recording over
const MAX_LEARN_S = 20;
// squelch looks at envelope energy over a window centered on the frame being
// decided, so the key path runs this many frames behind the audio
const DELAY_FRAMES = 75;
const WINDOW_FRAMES = DELAY_FRAMES * 2;
// envelope energy over noise alone needed to open the squelch
const OPEN_RATIO = 2.5;
// key never turns on under this many times the mean noise envelope
const NOISE_FLOOR = 2.2;
// boxcar length while learning the speed, short so fast code still separates
const LEARN_FILTER_MS = 12;
// tone has to be this far over the quieter side channel for the key to go
// down, so broadband clicks and room noise do not key it
const SIDE_RATIO = 2.5;
// tone has to beat the near channels by this much, otherwise it is another
// station close by leaking in
const NEAR_RATIO = 0.6;
// after jumping to a new station, the one just left gets its own channel.
// the tone has to beat it by this much, otherwise it is that station leaking
const AVOID_RATIO = 1.1;
// only stations this close leak in enough to matter
const AVOID_WITHIN_HZ = 160;
// boxcar length once the speed is known, in units
const FILTER_UNITS = 0.55;

export type DecoderEvents = {
  // committed text. conf is 0 to 1, how sure the decoder is about the character
  onText: (s: string, conf: number) => void;
  // the word still coming in, not committed yet
  onPending?: (word: string, conf: number[]) => void;
  onFrame?: (env: number, thr: number, key: boolean) => void;
};

export type DecoderStats = {
  tone: number | null;
  auto: boolean;
  wpm: number;
  snrDb: number;
  acquiring: boolean;
  open: boolean;
  pattern: string;
};

class History {
  private buf: Float32Array;
  private pos = 0;
  private filled = false;

  constructor(n: number) {
    this.buf = new Float32Array(n);
  }

  write(x: Float32Array) {
    for (let i = 0; i < x.length; i++) {
      this.buf[this.pos++] = x[i];
      if (this.pos === this.buf.length) {
        this.pos = 0;
        this.filled = true;
      }
    }
  }

  read(): Float32Array {
    if (!this.filled) return this.buf.slice(0, this.pos);
    const out = new Float32Array(this.buf.length);
    out.set(this.buf.subarray(this.pos));
    out.set(this.buf.subarray(0, this.pos), this.buf.length - this.pos);
    return out;
  }

  clear() {
    this.pos = 0;
    this.filled = false;
  }
}

function join(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// Whole receive chain. Feed it raw audio in any block size, it calls onText
// as characters come out. No DOM in here so it runs in a worklet or in node.
//
// While it is learning the speed of a new signal it records the audio. Once
// the speed is known it resets the key path and runs the recording through
// again with the filter set properly for that speed, so the first few
// characters get the same treatment as the rest.
export class CwDecoder {
  ratio = 0;

  private finder: ToneFinder;
  private detector: ToneDetector;
  private slicer: Slicer;
  private timer: MorseTimer;
  private history: History;
  private recording: Float32Array[] = [];
  private recorded = 0;
  private rerunDue = false;

  private key = false;
  private runFrames = 0;
  private pending = 0;
  private open = false;
  private delay = new Float32Array(DELAY_FRAMES);
  private sideDelay = new Float32Array(DELAY_FRAMES);
  private nearDelay = new Float32Array(DELAY_FRAMES);
  private avoidDelay = new Float32Array(DELAY_FRAMES);
  private delayPos = 0;
  private delayFill = 0;
  private energy = new Float64Array(WINDOW_FRAMES);
  private energyPos = 0;
  private energySum = 0;
  private frame = 0;
  private openUntil = 0;
  // gap so far, held until the next mark is known to be real
  private heldSpace = 0;
  private markSum = 0;
  private markFrames = 0;

  constructor(
    readonly sampleRate: number,
    private ev: DecoderEvents,
  ) {
    this.finder = new ToneFinder(sampleRate);
    this.detector = new ToneDetector(sampleRate);
    this.slicer = new Slicer(this.detector.frameMs);
    this.timer = new MorseTimer((s, conf) => this.ev.onText(s, conf));
    this.timer.onLearned = () => (this.rerunDue = true);
    this.timer.onRelearn = () => this.startRecording();
    this.timer.onPending = (w, c) => this.ev.onPending?.(w, c);
    this.history = new History(Math.round(sampleRate * PREROLL_S));
  }

  process(x: Float32Array) {
    let preroll: Float32Array | null = null;
    const before = this.finder.tone;
    if (this.finder.push(x)) {
      preroll = this.history.read();
      this.retune();
      // a run station and its callers usually sit close together and take
      // turns. keep the one just left out of the new one
      const now = this.finder.tone;
      const close = before !== null && now !== null && Math.abs(now - before) < AVOID_WITHIN_HZ;
      this.detector.setAvoid(close ? before : null);
    }
    this.history.write(x);
    if (this.timer.acquiring) this.record(x);

    const tone = this.finder.tone;
    if (tone === null) return;
    this.detector.setFreq(tone);
    this.setFilter();
    if (preroll) this.detector.process(preroll, this.onMag);
    this.detector.process(x, this.onMag);

    if (this.rerunDue) {
      this.rerunDue = false;
      const audio = join(this.recording);
      this.recording = [];
      this.recorded = 0;
      // station level starts over too. the learning pass can include the
      // tail of a different station that was just on, and carrying that over
      // would mark the real start of this one as weak
      this.resetKeyPath();
      this.setFilter();
      this.detector.process(audio, this.onMag);
    }
  }

  // off shows every word, even ones that look like noise
  setWordFilter(on: boolean) {
    this.timer.filter = on;
  }

  setTone(hz: number | null) {
    if (hz === null) this.finder.setAuto();
    else this.finder.setManual(hz);
    this.detector.setAvoid(null);
    this.retune();
  }

  reset() {
    this.history.clear();
    this.finder.reset();
    this.retune();
    this.timer.reset();
    this.startRecording();
  }

  // keyed signals on the band right now, strongest first
  get peaks() {
    return this.finder.peaks;
  }

  get stats(): DecoderStats {
    return {
      tone: this.finder.tone,
      auto: this.finder.auto,
      wpm: this.timer.wpm,
      snrDb: this.slicer.snrDb,
      acquiring: this.timer.acquiring,
      open: this.open,
      pattern: this.timer.current,
    };
  }

  private setFilter() {
    const ms = this.timer.acquiring ? LEARN_FILTER_MS : this.timer.unit * FILTER_UNITS;
    this.detector.setLength(Math.min(30, Math.max(3, ms / this.detector.frameMs)));
  }

  private record(x: Float32Array) {
    this.recording.push(x.slice());
    this.recorded += x.length;
    if (this.recorded > this.sampleRate * MAX_LEARN_S) this.startRecording();
  }

  private startRecording() {
    const pre = this.history.read();
    this.recording = [pre];
    this.recorded = pre.length;
  }

  private retune() {
    this.resetKeyPath();
    this.timer.restart();
    this.startRecording();
  }

  private resetKeyPath() {
    this.detector.reset();
    this.slicer.reset();
    this.key = false;
    this.runFrames = 0;
    this.pending = 0;
    this.delay.fill(0);
    this.sideDelay.fill(0);
    this.nearDelay.fill(0);
    this.avoidDelay.fill(0);
    this.delayPos = 0;
    this.delayFill = 0;
    this.energy.fill(0);
    this.energyPos = 0;
    this.energySum = 0;
    this.openUntil = 0;
    this.heldSpace = 0;
    this.markSum = 0;
    this.markFrames = 0;
  }

  private endMark(ms: number) {
    // how strong this mark was next to the station being followed. the
    // timer uses it to score each character
    const avg = this.markFrames ? this.markSum / this.markFrames : 0;
    const ref = this.slicer.ref;
    const quality = ref > 0 ? Math.min(1, avg / ref) : 1;
    this.timer.space(this.heldSpace);
    this.timer.mark(ms, quality);
    this.heldSpace = 0;
  }

  private onMag = (input: number, lo: number, hi: number, nearIn: number, avoidIn: number) => {
    // speed just got learned, the rest of this block gets handled in the rerun
    if (this.rerunDue) return;
    const frameMs = this.detector.frameMs;
    this.frame++;

    const e = input * input;
    this.energySum += e - this.energy[this.energyPos];
    this.energy[this.energyPos] = e;
    this.energyPos = (this.energyPos + 1) % WINDOW_FRAMES;

    const m = this.delay[this.delayPos];
    const side = this.sideDelay[this.delayPos];
    const near = this.nearDelay[this.delayPos];
    const avoid = this.avoidDelay[this.delayPos];
    this.delay[this.delayPos] = input;
    this.sideDelay[this.delayPos] = Math.min(lo, hi);
    this.nearDelay[this.delayPos] = nearIn;
    this.avoidDelay[this.delayPos] = avoidIn;
    this.delayPos = (this.delayPos + 1) % DELAY_FRAMES;
    if (this.delayFill < DELAY_FRAMES) {
      this.delayFill++;
      return;
    }

    // expected envelope power from noise alone, for this filter length
    const samples = this.detector.length * this.detector.hop;
    const noisePow = (4 * this.finder.noiseVar) / samples;
    this.ratio = noisePow > 0 ? this.energySum / WINDOW_FRAMES / noisePow : 0;
    if (this.ratio > OPEN_RATIO) {
      const holdMs = Math.max(400, 8 * this.timer.unit);
      this.openUntil = this.frame + holdMs / frameMs;
    }
    this.open = this.frame < this.openUntil;

    const noiseMean = Math.sqrt((Math.PI * this.finder.noiseVar) / samples);
    const minOn = Math.max(noiseMean * NOISE_FLOOR, side * SIDE_RATIO, near * NEAR_RATIO, avoid * AVOID_RATIO);
    const raw = this.slicer.update(m, this.open, minOn, noiseMean);

    // a state change has to hold for a bit before it counts, then the edge
    // gets backdated to where it really happened. anything well under a dit
    // is a noise blip or a dropout, not a real element
    const glitch = this.timer.acquiring ? 10 : Math.max(10, this.timer.dit * 0.3);
    const minRun = Math.min(20, Math.max(2, Math.round(glitch / frameMs)));
    this.runFrames++;
    if (this.key) {
      this.markSum += m;
      this.markFrames++;
    }
    if (raw !== this.key) {
      this.pending++;
      if (this.pending >= minRun) {
        const prevMs = (this.runFrames - this.pending) * frameMs;
        if (this.key) this.endMark(prevMs);
        else this.heldSpace += prevMs;
        this.key = raw;
        this.runFrames = this.pending;
        this.pending = 0;
        this.markSum = 0;
        this.markFrames = 0;
      }
    } else {
      this.pending = 0;
    }
    if (!this.key) this.timer.idle(this.heldSpace + this.runFrames * frameMs);

    this.ev.onFrame?.(m, this.slicer.threshold, this.key);
  };
}
