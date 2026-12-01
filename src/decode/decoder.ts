import { ToneFinder } from '../dsp/toneFinder';
import { ToneDetector } from '../dsp/detector';
import { Slicer } from '../dsp/slicer';
import { MorseTimer } from './timing';
import { markLevel, searchSpeed } from './speedSearch';

// audio kept from before the tone locks, so the start of the signal is there
const PREROLL_S = 2.5;
// give up on learning a speed after this long and start the recording over
const MAX_LEARN_S = 20;
// audio kept for checking the speed against, and how a speed found in it
// has to look before it replaces the one in use
const LONG_S = 8;
const SEARCH_EVERY_S = 1;
const SEARCH_RHYTHM = 0.5;
const SEARCH_MIN_SCORE = 0.6;
const SEARCH_MIN_MARKS = 10;
const SEARCH_CHANGE = Math.log(1.3);
// checks run right after learning a speed, whatever the rhythm
const SEARCHES_AFTER_LEARN = 5;
// a learned speed has to be backed up by a search before anything prints,
// for this long into a new signal
const CONFIRM_WITHIN_S = 4;
// marks too far down in the noise for their pitch to say a new station
// started
const STATION_MIN_SNR_DB = 12;
// share of the recorded marks' level a rerun starts the slicer at
const RERUN_LEVEL_SHARE = 0.6;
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
const AVOID_LEAK_MARGIN = 3;
const AVOID_MIN_RATIO = 0.9;
// boxcar length once the speed is known, in units
const FILTER_UNITS = 0.55;
// a mark this far over the noise (envelope, dB) counts as not clear at all,
// and this far as fully clear
const MARK_SNR_LOW_DB = 4;
const MARK_SNR_HIGH_DB = 14;
// a mark this far off the station's own frequency, after a gap of at least
// this many units, is a different station on nearly the same tone
const STATION_CHANGE_HZ = 7;
const STATION_GAP_UNITS = 1.2;
const STATION_MIN_MARK_MS = 25;
// fine tuning off the FFT tone, only when it is worth it and never further
// than the FFT could be wrong by
const VOICE_MARK_FRACTION = 0.3;
// rise plus fall longer than this many filter lengths, and this many ms,
// is a swell and not a keyed mark
const SLOW_EDGE_FILTERS = 4;
const SLOW_EDGE_MIN_MS = 80;
const SLOW_EDGE_PENALTY = 0.25;
const MAX_MARK_VALS = 2000;
const GLITCH_MAX_MS = 30;
// a mark this many filter lengths long gets its level and pitch checked,
// and fails if the level moves by this ratio end to end or the pitch slides
// this far between halves
const STEADY_MIN_FILTERS = 4;
const STEADY_LEVEL_RATIO = 2;
const STEADY_PITCH_HZ = 12;
// the level between marks this far over the noise means the key never
// really went up
const SHALLOW_SPACE_RATIO = 3;
const SHALLOW_PENALTY = 0.3;
const VOICE_ON_STATION_HZ = 4;
const FINE_MIN_HZ = 3;
const FINE_MAX_HZ = 25;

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

  // the last n samples
  tail(n: number): Float32Array {
    const all = this.read();
    return all.slice(Math.max(0, all.length - n));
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

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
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
  private longHistory: History;
  private sinceSearch = 0;
  // mark level of audio being gone back over, 0 when live
  private rerunLevel = 0;
  // checks still owed right after learning, and how much has been printed
  // and how much audio has gone by since
  private searchesLeft = 0;
  private printed = 0;
  private sinceLearn = 0;
  private recording: Float32Array[] = [];
  private recorded = 0;
  private rerunDue = false;

  private key = false;
  private runFrames = 0;
  private pending = 0;
  private open = false;
  private noiseMean = 0;
  private delay = new Float32Array(DELAY_FRAMES);
  private sideDelay = new Float32Array(DELAY_FRAMES);
  private nearDelay = new Float32Array(DELAY_FRAMES);
  private avoidDelay = new Float32Array(DELAY_FRAMES);
  private stepReDelay = new Float32Array(DELAY_FRAMES);
  private stepImDelay = new Float32Array(DELAY_FRAMES);
  // the tone the detector was on for each frame, it drifts to follow the
  // station so mark frequencies are kept as absolute Hz
  private toneDelay = new Float32Array(DELAY_FRAMES);
  private rawDelay = new Float32Array(DELAY_FRAMES);
  // whether a voice was in the room for each frame, and how many frames of
  // the current mark had one
  private voiceDelay = new Uint8Array(DELAY_FRAMES);
  private markVoice = 0;
  // envelope over the current mark, for how sharp its edges are
  private markVals: number[] = [];
  private markStepRe: number[] = [];
  private markStepIm: number[] = [];
  // the lowest the envelope got in the space going on, and the last one
  private spaceMin = Infinity;
  private lastSpaceMin = 0;
  private lastMarkHz = NaN;
  private markTone = 0;
  private markToneFrames = 0;
  private currentTone = 0;
  // phase steps summed over the current mark, for its exact frequency
  private markRe = 0;
  private markIm = 0;
  // where the station being copied sits against the tone, from its last marks
  private stationHzs: { hz: number; i: number }[] = [];
  // count of marks so far, and the first one after the last gap long
  // enough for a station change
  private markIndex = 0;
  private boundary = 0;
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
  // a new station came on, set to how far back its first mark started
  private changeBack = 0;
  private live = false;
  // station frequency less the FFT tone, from the phase of recent marks
  private fineHz = 0;

  constructor(
    readonly sampleRate: number,
    private ev: DecoderEvents,
  ) {
    this.finder = new ToneFinder(sampleRate);
    this.detector = new ToneDetector(sampleRate);
    this.slicer = new Slicer(this.detector.frameMs);
    this.timer = new MorseTimer((s, conf) => {
      if (s !== ' ') this.printed++;
      this.ev.onText(s, conf);
    });
    this.timer.onLearned = () => (this.rerunDue = true);
    this.timer.onRelearn = () => this.startRecording();
    this.timer.onPending = (w, c) => this.ev.onPending?.(w, c);
    this.history = new History(Math.round(sampleRate * PREROLL_S));
    this.longHistory = new History(Math.round(sampleRate * LONG_S));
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
    this.longHistory.write(x);
    if (this.timer.acquiring) this.record(x);

    const tone = this.finder.tone;
    if (tone === null) return;
    // the FFT only knows the tone to a bin or so. the marks' own phase says
    // exactly where the station is, so sit the filter right on it
    const fine = Math.abs(this.fineHz) > FINE_MIN_HZ ? this.fineHz : 0;
    this.detector.setFreq(tone + fine);
    this.currentTone = tone + fine;
    this.setFilter();
    if (preroll) this.detector.process(preroll, this.onMag);
    this.live = true;
    this.detector.process(x, this.onMag);
    this.live = false;

    if (this.changeBack > 0) {
      // a different station started on about the same tone. its speed can
      // be nothing like the last one's, so learn it fresh from its first
      // mark, the same way a tone switch does
      const audio = this.history.tail(this.changeBack + x.length);
      this.changeBack = 0;
      this.resetKeyPath();
      this.timer.restart();
      this.recording = [audio];
      this.recorded = audio.length;
      this.setFilter();
      this.detector.process(audio, this.onMag);
    }

    if (this.rerunDue) {
      this.rerunDue = false;
      const audio = join(this.recording);
      // down in the noise the marks the speed was learned from can be
      // blips. when a search over the audio can not back the speed up,
      // keep listening a while longer before printing anything
      if (!this.timer.burstDone && this.recorded < this.sampleRate * CONFIRM_WITHIN_S && !this.confirmed(audio)) {
        this.timer.unlearn();
        this.recording = [audio];
        this.setFilter();
        return;
      }
      this.recording = [];
      this.recorded = 0;
      this.checkSpeed(audio);
      this.sinceSearch = 0;
      this.searchesLeft = SEARCHES_AFTER_LEARN;
      this.printed = 0;
      this.sinceLearn = audio.length;
      // station level starts over too. the learning pass can include the
      // tail of a different station that was just on, and carrying that over
      // would mark the real start of this one as weak
      this.resetKeyPath();
      this.setFilter();
      this.rerunWith(audio);
    }

    // copy going wrong, the speed may be off. check it against the last
    // few seconds
    this.sinceSearch += x.length;
    this.sinceLearn += x.length;
    const due = this.searchesLeft > 0 || this.timer.rhythm < SEARCH_RHYTHM;
    if (!this.timer.acquiring && this.sinceSearch > this.sampleRate * SEARCH_EVERY_S && due) {
      this.sinceSearch = 0;
      if (this.searchesLeft > 0) this.searchesLeft--;
      const audio = this.longHistory.tail(this.sinceLearn);
      if (this.checkSpeed(audio)) {
        this.searchesLeft = 0;
        // nothing came out at the wrong speed, so nothing will come out
        // twice. go over what was heard since learning at the right one
        if (this.printed === 0) {
          this.resetKeyPath();
          this.setFilter();
          this.rerunWith(audio);
        } else this.setFilter();
      }
    }
  }

  // Goes back over recorded audio. The whole of it is known up front, so the
  // slicer gets the level the station's marks come in at before it starts,
  // and noise ahead of the first mark does not key it
  private rerunWith(audio: Float32Array) {
    this.rerunLevel = markLevel(audio, this.sampleRate, this.currentTone, this.detector.length) * RERUN_LEVEL_SHARE;
    this.detector.process(audio, this.onMag);
    this.rerunLevel = 0;
  }

  // a search over the audio finds a speed that agrees with the one learned
  private confirmed(audio: Float32Array): boolean {
    const fit = searchSpeed(audio, this.sampleRate, this.currentTone);
    if (!fit || fit.score < SEARCH_MIN_SCORE || fit.marks < SEARCH_MIN_MARKS) return false;
    return Math.abs(Math.log(fit.unit / this.timer.unit)) < SEARCH_CHANGE;
  }

  // Looks for the speed the audio fits best and switches to it when that is
  // clearly not the one in use. Learning live goes wrong down in the noise,
  // blips make it think the code is far faster than it is
  private checkSpeed(audio: Float32Array): boolean {
    const fit = searchSpeed(audio, this.sampleRate, this.currentTone);
    if (!fit || fit.score < SEARCH_MIN_SCORE || fit.marks < SEARCH_MIN_MARKS) return false;
    if (Math.abs(Math.log(fit.unit / this.timer.unit)) < SEARCH_CHANGE) return false;
    this.timer.forceSpeed(fit.dit, fit.dah, fit.gap);
    return true;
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
    this.fineHz = 0;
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
    this.stepReDelay.fill(0);
    this.stepImDelay.fill(0);
    this.toneDelay.fill(0);
    this.rawDelay.fill(0);
    this.voiceDelay.fill(0);
    this.markVoice = 0;
    this.markVals.length = 0;
        this.markStepRe.length = 0;
        this.markStepIm.length = 0;
    this.spaceMin = Infinity;
    this.lastSpaceMin = 0;
    this.markTone = 0;
    this.markToneFrames = 0;
    this.markRe = 0;
    this.markIm = 0;
    this.stationHzs = [];
    this.markIndex = 0;
    this.boundary = 0;
    this.delayPos = 0;
    this.delayFill = 0;
    this.energy.fill(0);
    this.energyPos = 0;
    this.energySum = 0;
    this.openUntil = 0;
    this.heldSpace = 0;
    this.changeBack = 0;
    this.markSum = 0;
    this.markFrames = 0;
  }

  private endMark(ms: number) {
    // how strong this mark was next to the station being followed. the
    // timer uses it to score each character
    const avg = this.markFrames ? this.markSum / this.markFrames : 0;
    const ref = this.slicer.ref;
    const level = ref > 0 ? Math.min(1, avg / ref) : 1;
    // and how far it stood above the noise. a station followed down into
    // the noise has every mark at its own level, so level alone reads it as
    // perfect. this pulls those down
    const snr = this.noiseMean > 0 ? 20 * Math.log10(Math.max(1e-9, avg) / this.noiseMean) : 30;
    const clear = Math.min(1, Math.max(0, (snr - MARK_SNR_LOW_DB) / (MARK_SNR_HIGH_DB - MARK_SNR_LOW_DB)));
    // a mark heard while somebody was talking is most likely the talking
    // unless it sits right on the station's own frequency, a voice drifts
    // all over the place while a CW note holds still
    const voiced = this.markFrames > 0 && this.markVoice / this.markFrames > VOICE_MARK_FRACTION;
    const steady = this.stationHzs.length >= 3;
    const stationNow = steady ? median(this.stationHzs.map((m) => m.hz)) : 0;
    const tail = this.newStation(ms, snr);
    const onStation = steady && Math.abs(this.lastMarkHz - stationNow) < VOICE_ON_STATION_HZ;
    const sloppy = this.slowEdges() || this.notSteady();
    // keyed CW drops right down to the noise between marks. a carrier or hum
    // swelling up and down never gets there, it just dips a little
    const shallow = this.noiseMean > 0 && this.lastSpaceMin > this.noiseMean * SHALLOW_SPACE_RATIO;
    const quality =
      level *
      (0.7 + 0.3 * clear) *
      (voiced ? (onStation ? 0.85 : 0.1) : 1) *
      (sloppy ? SLOW_EDGE_PENALTY : 1) *
      (shallow ? SHALLOW_PENALTY : 1);
    this.timer.space(this.heldSpace);
    if (tail !== null) {
      this.timer.stationChange(tail);
      // learn the new one over from where it started, when that is still
      // in the history. a little slack before its first mark
      if (this.live && tail === 0) {
        const frames = DELAY_FRAMES + ms / this.detector.frameMs + this.pending + 20;
        this.changeBack = Math.round(frames * this.detector.hop);
      }
    }
    this.timer.mark(ms, quality);
    this.heldSpace = 0;
  }

  // A key switches a carrier on and off in a few ms, so through the filter
  // a mark climbs to full strength in about one filter length and drops the
  // same way. A hum or carrier swelling up and down, or a voice, takes far
  // longer to get there. Rise plus fall well past what the filter explains
  // means it was not keyed.
  private slowEdges(): boolean {
    const v = this.markVals;
    if (v.length < 6) return false;
    const sorted = [...v].sort((a, b) => a - b);
    const top = sorted[Math.floor(sorted.length * 0.9)];
    const near = top * 0.8;
    let rise = 0;
    while (rise < v.length && v[rise] < near) rise++;
    let fall = 0;
    while (fall < v.length && v[v.length - 1 - fall] < near) fall++;
    // both edges have to be slow. a fade going on during a long dah slopes
    // one side, a swell or a voice is slow on both
    const edgeMs = Math.min(rise, fall) * this.detector.frameMs;
    const filterMs = this.detector.length * this.detector.frameMs;
    return edgeMs > Math.max(SLOW_EDGE_MIN_MS, SLOW_EDGE_FILTERS * filterMs) / 2;
  }

  // A keyed carrier holds one level and one pitch for the length of a mark.
  // A piano note dies away as it goes, and a voice slides in pitch, even
  // inside a single long mark. Only marks long enough to have a middle to
  // look at get judged.
  private notSteady(): boolean {
    const v = this.markVals;
    const filter = this.detector.length;
    if (v.length < STEADY_MIN_FILTERS * filter) return false;
    // drop the edges, a filter length each side
    const a = Math.floor(filter);
    const b = v.length - Math.floor(filter);
    const third = Math.floor((b - a) / 3);
    if (third < 2) return false;
    let first = 0;
    let last = 0;
    for (let i = a; i < a + third; i++) first += v[i];
    for (let i = b - third; i < b; i++) last += v[i];
    if (first > 0 && last > 0 && Math.abs(Math.log(last / first)) > Math.log(STEADY_LEVEL_RATIO)) return true;
    // pitch over the first and second half of the middle
    const half = Math.floor((b - a) / 2);
    let r1 = 0;
    let i1 = 0;
    let r2 = 0;
    let i2 = 0;
    for (let i = a; i < a + half; i++) {
      r1 += this.markStepRe[i];
      i1 += this.markStepIm[i];
    }
    for (let i = a + half; i < b; i++) {
      r2 += this.markStepRe[i];
      i2 += this.markStepIm[i];
    }
    const toHz = 1 / (2 * Math.PI * (this.detector.frameMs / 1000));
    const slide = Math.abs(Math.atan2(i2, r2) - Math.atan2(i1, r1)) * toHz;
    return slide > STEADY_PITCH_HZ;
  }

  // Callers in a pileup often sit within 10 or 20 Hz of the run station and
  // come straight back after it, close enough that the filter passes both
  // and the gap between them is shorter than a word gap. Without this the
  // two run together into one word, WH7TJA1ZZ. Each mark's exact frequency
  // comes from how fast its phase turns, and a mark well off from the
  // station's recent ones after a gap means somebody else started sending.
  private newStation(ms: number, snr = 30): number | null {
    const re = this.markRe;
    const im = this.markIm;
    this.markRe = 0;
    this.markIm = 0;
    const index = this.markIndex++;
    this.lastMarkHz = NaN;
    if (this.heldSpace >= STATION_GAP_UNITS * this.timer.unit) this.boundary = index;
    // too short to measure well
    // too short to measure well, or too far down in the noise for its pitch
    // to mean much
    if (ms < STATION_MIN_MARK_MS || (re === 0 && im === 0) || snr < STATION_MIN_SNR_DB) return null;
    const base = this.markToneFrames ? this.markTone / this.markToneFrames : this.currentTone;
    this.markTone = 0;
    this.markToneFrames = 0;
    const hz = base + Math.atan2(im, re) / (2 * Math.PI * (this.detector.frameMs / 1000));
    this.lastMarkHz = hz;
    // the station is the median of its last few marks from before the last
    // real gap, one stray reading does not move it
    const before = this.stationHzs.filter((m) => m.i < this.boundary).map((m) => m.hz);
    before.sort((a, b) => a - b);
    const tail = index - this.boundary;
    const changed = before.length >= 3 && tail <= 3 && Math.abs(hz - before[Math.floor(before.length / 2)]) > STATION_CHANGE_HZ;
    if (changed) this.stationHzs = this.stationHzs.filter((m) => m.i >= this.boundary);
    this.stationHzs.push({ hz, i: index });
    if (this.stationHzs.length > 6) this.stationHzs.shift();
    const tone = this.finder.tone;
    if (tone !== null && this.stationHzs.length >= 3) {
      const all = this.stationHzs.map((m) => m.hz).sort((a, b) => a - b);
      const fine = all[Math.floor(all.length / 2)] - tone;
      this.fineHz = Math.abs(fine) < FINE_MAX_HZ ? fine : 0;
    }
    return changed ? tail : null;
  }

  // strongest envelope in the delay line, the next DELAY_FRAMES of audio
  private lookahead() {
    let top = 0;
    for (let i = 0; i < DELAY_FRAMES; i++) top = Math.max(top, this.delay[i]);
    return top;
  }

  private onMag = (input: number, lo: number, hi: number, nearIn: number, avoidIn: number, stepReIn = 0, stepImIn = 0, rawIn = input) => {
    // speed just got learned, or a new station came on. the rest of this
    // block gets handled in the rerun
    if (this.rerunDue || this.changeBack > 0) return;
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
    const stepRe = this.stepReDelay[this.delayPos];
    const stepIm = this.stepImDelay[this.delayPos];
    const toneAt = this.toneDelay[this.delayPos];
    // plain magnitude, before the phase lock, for judging edges
    const plain = this.rawDelay[this.delayPos];
    this.rawDelay[this.delayPos] = rawIn;
    const voiceAt = this.voiceDelay[this.delayPos];
    // going back over recorded audio the voice check has moved on, its
    // reading now says nothing about back then
    this.voiceDelay[this.delayPos] = this.finder.voice && this.live ? 1 : 0;
    this.stepReDelay[this.delayPos] = stepReIn;
    this.stepImDelay[this.delayPos] = stepImIn;
    this.toneDelay[this.delayPos] = this.currentTone;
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
    const noisePow = ((4 * this.finder.noiseVar) / samples) * this.detector.noisePowFactor;
    this.ratio = noisePow > 0 ? this.energySum / WINDOW_FRAMES / noisePow : 0;
    if (this.ratio > OPEN_RATIO) {
      const holdMs = Math.max(400, 8 * this.timer.unit);
      this.openUntil = this.frame + holdMs / frameMs;
    }
    this.open = this.frame < this.openUntil;

    const noiseMean = Math.sqrt((Math.PI * this.finder.noiseVar) / samples) * this.detector.noiseFactor;
    this.noiseMean = noiseMean;
    // while learning, the avoided station only blocks what could be its own
    // leak through the short wide filter. a fixed ratio there wiped out the
    // first marks of a caller 35 Hz off and the speed came out wrong
    const avoidMin = this.timer.acquiring
      ? avoid * Math.min(AVOID_RATIO, Math.max(AVOID_MIN_RATIO, this.detector.avoidLeak * AVOID_LEAK_MARGIN))
      : avoid * AVOID_RATIO;
    const minOn = Math.max(noiseMean * NOISE_FLOOR, side * SIDE_RATIO, near * NEAR_RATIO, avoidMin);
    // the delay line holds what is coming next. on a fresh signal the slicer
    // uses its level to set where the key goes down
    const ahead = this.slicer.fresh ? Math.max(this.lookahead(), this.rerunLevel) : 0;
    const raw = this.slicer.update(m, this.open, minOn, noiseMean, ahead);

    // a state change has to hold for a bit before it counts, then the edge
    // gets backdated to where it really happened. anything well under a dit
    // is a noise blip or a dropout, not a real element
    // capped, so a speed learned far too slow cannot hide the real dits
    const glitch = this.timer.acquiring ? 10 : Math.min(GLITCH_MAX_MS, Math.max(10, this.timer.dit * 0.3));
    const minRun = Math.min(20, Math.max(2, Math.round(glitch / frameMs)));
    this.runFrames++;
    if (this.key) {
      this.markSum += m;
      this.markFrames++;
      this.markRe += stepRe;
      this.markIm += stepIm;
      this.markTone += toneAt;
      this.markToneFrames++;
      this.markVoice += voiceAt;
      if (this.markVals.length < MAX_MARK_VALS) {
        this.markVals.push(plain);
        this.markStepRe.push(stepRe);
        this.markStepIm.push(stepIm);
      }
    } else {
      this.spaceMin = Math.min(this.spaceMin, m);
    }
    if (raw !== this.key) {
      this.pending++;
      if (this.pending >= minRun) {
        const prevMs = (this.runFrames - this.pending) * frameMs;
        if (this.key) this.endMark(prevMs);
        else {
          this.heldSpace += prevMs;
          this.lastSpaceMin = this.spaceMin;
        }
        this.spaceMin = Infinity;
        this.key = raw;
        this.runFrames = this.pending;
        this.pending = 0;
        this.markSum = 0;
        this.markFrames = 0;
        this.markRe = 0;
        this.markIm = 0;
        this.markTone = 0;
        this.markToneFrames = 0;
        this.markVoice = 0;
        this.markVals.length = 0;
        this.markStepRe.length = 0;
        this.markStepIm.length = 0;
      }
    } else {
      this.pending = 0;
    }
    if (!this.key) this.timer.idle(this.heldSpace + this.runFrames * frameMs);

    this.ev.onFrame?.(m, this.slicer.threshold, this.key);
  };
}
