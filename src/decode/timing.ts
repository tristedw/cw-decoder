import { lookup, UNKNOWN } from './morse';

const WINDOW = 24;
const LEARN_MARKS = 8;
const RELEARN_MS = 3000;
const DEFAULT_DIT = 60; // 20 wpm
const CARRIER_MS = 1500;
// fewest marks a burst needs before it counts as a transmission
const MIN_BURST = 4;

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Takes key up / key down durations and turns them into text. Learns the
// speed from the last couple dozen marks by splitting them into a dit
// cluster and a dah cluster.
//
// A new signal starts in learning mode: it only collects timing, prints
// nothing, and calls onLearned once it has enough. The decoder then feeds
// the same audio through again and this time it prints.
export class MorseTimer {
  dit = DEFAULT_DIT;
  dah = DEFAULT_DIT * 3;
  gap = DEFAULT_DIT;
  acquiring = true;
  onLearned?: () => void;
  onRelearn?: () => void;

  private gapKnown = false;
  private marks: number[] = [];
  private spaces: number[] = [];
  private split = false;
  private pattern = '';
  private charDone = true;
  private wordDone = true;
  private last = '';

  constructor(private emit: (s: string) => void) {}

  // the basic time unit, used for spacing
  get unit() {
    return this.gapKnown ? (this.dit + this.gap) / 2 : this.dit;
  }

  get wpm() {
    return 1200 / this.unit;
  }

  // dits and dahs of the character being keyed right now
  get current() {
    return this.acquiring ? '' : this.pattern;
  }

  reset() {
    this.dit = DEFAULT_DIT;
    this.dah = DEFAULT_DIT * 3;
    this.gap = DEFAULT_DIT;
    this.restart();
    this.last = '';
  }

  // new signal, forget the timing stats but keep the speed as a starting guess
  restart() {
    if (this.last && this.last !== ' ') this.out(' ');
    this.acquiring = true;
    this.clearStats();
    this.gapKnown = false;
    this.pattern = '';
    this.charDone = true;
    this.wordDone = true;
  }

  mark(ms: number) {
    this.learnMark(ms);
    if (this.acquiring) {
      if (this.marks.length >= LEARN_MARKS || (this.split && this.marks.length >= 4)) this.learned();
      return;
    }
    this.applyMark(ms);
  }

  // a space that just ended
  space(ms: number) {
    this.learnSpace(ms);
    if (!this.acquiring) this.applySpace(ms);
  }

  // key is up and has been for ms so far
  idle(ms: number) {
    if (this.acquiring) {
      // short burst then quiet. a real short transmission still has a few
      // elements, one or two lone blips is noise and gets dropped
      if (ms > Math.max(800, 8 * this.unit)) {
        if (this.marks.length >= MIN_BURST) this.learned();
        else if (this.marks.length) this.clearStats();
      }
      return;
    }
    this.applySpace(ms);
    if (ms > RELEARN_MS && this.marks.length) {
      this.acquiring = true;
      this.clearStats();
      this.onRelearn?.();
    }
  }

  private learned() {
    this.acquiring = false;
    // the decoder runs the audio through again, so start the stats over
    this.clearStats();
    this.onLearned?.();
  }

  private clearStats() {
    this.marks = [];
    this.spaces = [];
    this.split = false;
  }

  private isCarrier(ms: number) {
    return ms > CARRIER_MS || (!this.acquiring && this.marks.length >= 8 && ms > 4 * this.dah);
  }

  private applyMark(ms: number) {
    if (this.isCarrier(ms)) {
      this.pattern = '';
      this.charDone = true;
      return;
    }
    this.pattern += ms < (this.dit + this.dah) / 2 ? '.' : '-';
    this.charDone = false;
    this.wordDone = false;
  }

  private applySpace(ms: number) {
    const u = this.unit;
    if (!this.charDone && ms >= 2 * u) {
      this.out(this.pattern.length > 8 ? UNKNOWN : lookup(this.pattern));
      this.pattern = '';
      this.charDone = true;
    }
    if (this.charDone && !this.wordDone && ms >= 4.6 * u) {
      this.out(' ');
      this.wordDone = true;
    }
  }

  private out(s: string) {
    this.last = s;
    this.emit(s);
  }

  private learnMark(ms: number) {
    if (this.isCarrier(ms)) return;
    this.marks.push(ms);
    if (this.marks.length > WINDOW) this.marks.shift();
    this.estimate();
  }

  private learnSpace(ms: number) {
    if (ms > 2000) return;
    this.spaces.push(ms);
    if (this.spaces.length > WINDOW) this.spaces.shift();
    this.updateGap();
  }

  private updateGap() {
    const short = this.spaces.filter((s) => s < 2 * this.dit).slice(-10);
    if (short.length >= 3) {
      this.gap = median(short);
      this.gapKnown = true;
    }
  }

  private shortSpace(): number | null {
    if (this.spaces.length < 3) return null;
    const s = [...this.spaces].sort((a, b) => a - b);
    return s[Math.floor(s.length * 0.25)];
  }

  private estimate() {
    // drop anything way under the typical mark, those are blips that got
    // past the glitch filter
    const floor = median(this.marks) * 0.35;
    const logs = this.marks
      .filter((m) => m >= floor)
      .map(Math.log)
      .sort((x, y) => x - y);
    const n = logs.length;
    if (!n) return;
    let c1 = logs[0];
    let c2 = logs[n - 1];
    let split = false;

    if (n >= 2 && c2 - c1 > Math.log(1.6)) {
      // two clusters, split and recentre a few times. medians so a stray
      // blip or a stretched element does not drag the estimate around
      for (let it = 0; it < 8; it++) {
        const mid = (c1 + c2) / 2;
        const lo = logs.filter((l) => l < mid);
        const hi = logs.filter((l) => l >= mid);
        if (!lo.length || !hi.length) break;
        c1 = median(lo);
        c2 = median(hi);
      }
      split = c2 - c1 > Math.log(2);
    }

    this.split = split;
    if (split) {
      this.dit = Math.exp(c1);
      this.dah = Math.exp(c2);
    } else {
      // only one length seen, work out if they are dits or dahs
      const m = Math.exp(median(logs));
      const g = this.shortSpace();
      const isDah = g !== null ? m > 2 * g : m > (this.dit + this.dah) / 2;
      if (isDah) {
        this.dah = m;
        this.dit = m / 3;
      } else {
        this.dit = m;
        this.dah = m * 3;
      }
    }
    this.updateGap();
  }
}
