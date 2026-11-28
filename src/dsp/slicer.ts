function coef(dtMs: number, tauMs: number) {
  return 1 - Math.exp(-dtMs / tauMs);
}

const FRESH_MS = 1000;

// Turns the envelope into key up / key down. Keeps a running average of the
// level while the key is down (mark) and while it is up (space) and puts the
// threshold between them. Averages hold up in noise much better than peak
// and floor trackers, which chase the noise spikes and dips.
//
// A peak tracker is only used to get going on a new signal, before any marks
// have been seen. After that it lags behind fading and holds the threshold
// too high, so the mark average is the only reference.
export class Slicer {
  mark = 0;
  space = 0;
  peak = 0;
  key = false;
  // level of the station being followed. rises with accepted marks, follows
  // them down in a fade and slowly lets go when the station goes quiet
  ref = 0;

  private started = false;
  private sinceMark = 0;
  private freshFrames: number;
  private aPeakUp: number;
  private aPeakDown: number;
  private aLevel: number;
  private aSpaceUp: number;
  private aFollowDown: number;
  private aRefUp: number;
  private aRefDown: number;
  private refDecay: number;

  constructor(
    frameMs: number,
    private squelch = 2.4,
  ) {
    this.freshFrames = FRESH_MS / frameMs;
    this.aPeakUp = coef(frameMs, 20);
    this.aPeakDown = coef(frameMs, 300);
    this.aLevel = coef(frameMs, 30);
    this.aSpaceUp = coef(frameMs, 400);
    this.aFollowDown = coef(frameMs, 600);
    this.aRefUp = coef(frameMs, 150);
    this.aRefDown = coef(frameMs, 80);
    this.refDecay = Math.exp(-frameMs / 8000);
  }

  reset() {
    this.mark = 0;
    this.space = 0;
    this.peak = 0;
    this.key = false;
    this.ref = 0;
    this.started = false;
    this.sinceMark = this.freshFrames;
  }

  // noise is the expected envelope from noise alone, if known. it seeds the
  // space level and the key never turns on under minOn
  update(m: number, allow = true, minOn = 0, noise = 0): boolean {
    if (!this.started) {
      this.space = noise > 0 ? noise : m;
      this.mark = Math.max(m, this.space);
      this.peak = this.mark;
      this.started = true;
      this.sinceMark = this.freshFrames;
    }

    this.peak += (m - this.peak) * (m > this.peak ? this.aPeakUp : this.aPeakDown);
    this.ref *= this.refDecay;
    if (this.key) {
      this.mark += (m - this.mark) * this.aLevel;
      // follows the smoothed mark level, not raw peaks, so noise spikes do
      // not push it up. only marks near the station level move it down, so
      // weak junk that got through does not drag it
      const lvl = this.mark;
      if (lvl > this.ref) this.ref += (lvl - this.ref) * this.aRefUp;
      else if (lvl > this.ref * 0.5) this.ref += (lvl - this.ref) * this.aRefDown;
      this.sinceMark = 0;
    } else {
      // slow to rise, so a signal the key missed does not get soaked up
      // into the space level
      this.space += (m - this.space) * (m > this.space ? this.aSpaceUp : this.aLevel);
      // if the signal fades out between marks, bring the mark level down too
      if (this.peak < this.mark) this.mark += (this.peak - this.mark) * this.aFollowDown;
      this.sinceMark++;
    }
    if (this.mark < this.space) this.mark = this.space;

    const fresh = this.sinceMark >= this.freshFrames;
    const hi = fresh ? Math.max(this.mark, this.peak * 0.8) : this.mark;
    const span = hi - this.space;
    const open = allow && hi > 1e-5 && hi > this.space * this.squelch;
    if (!open) this.key = false;
    else if (this.key) {
      if (m < this.space + span * 0.35) this.key = false;
    } else if (m > Math.max(this.space + span * 0.5, minOn)) {
      this.key = true;
      // first mark of a new signal, start the mark level where the peak
      // tracker has it instead of down in the noise
      if (fresh) this.mark = hi;
    }
    this.hi = hi;
    return this.key;
  }

  private hi = 0;

  get threshold() {
    return this.space + (this.hi - this.space) * 0.45;
  }

  get snrDb() {
    return 20 * Math.log10(Math.max(this.mark, 1e-12) / Math.max(this.space, 1e-12));
  }
}
