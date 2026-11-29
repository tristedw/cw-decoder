import { decodeChar, keepWord, type Element } from './charDecoder';

const WINDOW = 24;
const LEARN_MARKS = 8;
const RELEARN_MS = 3000;
const DEFAULT_DIT = 60; // 20 wpm
const CARRIER_MS = 1500;
// fewest marks a burst needs before it counts as a transmission
const MIN_BURST = 4;
// 60 and 5 wpm, nothing real is outside that
// characters scoring under this are dropped as junk, weak callers and noise
// in the gaps between the station being followed
const DROP_CONF = 0.35;
const MIN_DIT = 20;
const MAX_DIT = 240;
// a word this long with no gap is junk running together, commit it anyway
const MAX_WORD = 16;
// marks this much shorter than a dit are noise once the speed is known
const BLIP_DITS = 0.5;
// dah to dit ratio past this is not one station's keying
const MAX_DAH_RATIO = 4.5;

// two cluster split of sorted log lengths, medians of each side
function twoMeans(logs: number[]): [number, number] | null {
  if (logs.length < 4) return null;
  let a = logs[0];
  let b = logs[logs.length - 1];
  if (b - a < Math.log(1.6)) return null;
  for (let it = 0; it < 8; it++) {
    const mid = (a + b) / 2;
    const lo = logs.filter((l) => l < mid);
    const hi = logs.filter((l) => l >= mid);
    if (!lo.length || !hi.length) return null;
    a = median(lo);
    b = median(hi);
  }
  return [a, b];
}

function clampDit(ms: number) {
  return Math.min(MAX_DIT, Math.max(MIN_DIT, ms));
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Takes key up / key down durations and turns them into text. Learns the
// speed from the last couple dozen marks by splitting them into a dit
// cluster and a dah cluster.
//
// Characters build up into a word that only gets committed once the word gap
// shows up. The word in progress goes out through onPending so it can be
// shown live, then it either gets committed through emit or thrown out as
// noise.
//
// A new signal starts in learning mode: it only collects timing, prints
// nothing, and calls onLearned once it has enough. The decoder then feeds
// the same audio through again and this time it prints.
export class MorseTimer {
  dit = DEFAULT_DIT;
  dah = DEFAULT_DIT * 3;
  gap = DEFAULT_DIT;
  acquiring = true;
  // off shows everything, even words that look like noise
  filter = true;
  onLearned?: () => void;
  onRelearn?: () => void;
  onPending?: (word: string, conf: number[]) => void;

  private gapKnown = false;
  private marks: number[] = [];
  private spaces: number[] = [];
  private split = false;
  private els: Element[] = [];
  private gaps: number[] = [];
  private word: string[] = [];
  private wordConf: number[] = [];
  private charDone = true;
  private wordDone = true;
  private last = '';

  constructor(private emit: (s: string, conf: number) => void) {}

  // the basic time unit, used for spacing
  get unit() {
    return this.gapKnown ? (this.dit + this.gap) / 2 : this.dit;
  }

  get wpm() {
    return 1200 / this.unit;
  }

  // dits and dahs of the character being keyed right now
  get current() {
    if (this.acquiring) return '';
    const mid = (this.dit + this.dah) / 2;
    return this.els.map((e) => (e.ms < mid ? '.' : '-')).join('');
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
    this.commitWord();
    if (this.last && this.last !== ' ') this.out(' ', 1);
    this.acquiring = true;
    this.clearStats();
    this.gapKnown = false;
    this.clearChar();
    this.wordDone = true;
  }

  // quality is how strong the mark was next to the station level, 0 to 1
  mark(ms: number, quality = 1) {
    // weak junk does not get to teach the speed
    if (quality >= DROP_CONF) this.learnMark(ms);
    if (this.acquiring) {
      if (this.marks.length >= LEARN_MARKS || (this.split && this.marks.length >= 4)) this.learned();
      return;
    }
    this.applyMark(ms, quality);
  }

  // a space that just ended
  space(ms: number) {
    this.learnSpace(ms);
    if (this.acquiring) return;
    // a gap inside a character, kept for working out bad patterns
    if (!this.charDone && this.els.length && ms < 2 * this.unit) this.gaps.push(ms);
    this.applySpace(ms);
  }

  // somebody else started sending on about the same tone. whatever was being
  // built belongs to the last station, so finish it off as its own word
  // tail is how many of the latest marks already belong to the new one,
  // when its first marks were too short to tell apart
  stationChange(tail = 0) {
    if (this.acquiring) return;
    const n = Math.min(tail, this.els.length);
    const keepEls = this.els.slice(this.els.length - n);
    const keepGaps = n > 1 ? this.gaps.slice(-(n - 1)) : [];
    this.els = this.els.slice(0, this.els.length - n);
    this.gaps = this.gaps.slice(0, Math.max(0, this.els.length - 1));
    if (!this.els.length) this.clearChar();
    this.applySpace(10 * this.unit);
    this.wordDone = true;
    if (keepEls.length) {
      this.els = keepEls;
      this.gaps = keepGaps;
      this.charDone = false;
    }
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
    // the decoder runs the audio through again, so start the stats and any
    // half built character over
    this.clearStats();
    this.clearChar();
    this.word = [];
    this.wordConf = [];
    this.wordDone = true;
    this.onPending?.('', []);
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

  private clearChar() {
    this.els = [];
    this.gaps = [];
    this.charDone = true;
  }

  private applyMark(ms: number, quality: number) {
    if (this.isCarrier(ms)) {
      this.clearChar();
      return;
    }
    // way under a dit once the speed is known, a blip and not an element
    if (this.isBlip(ms)) return;
    this.els.push({ ms, q: quality });
    this.charDone = false;
  }

  private applySpace(ms: number) {
    const u = this.unit;
    if (!this.charDone && ms >= 2 * u) {
      const g = decodeChar(this.els, this.gaps, this.dit, this.dah, u);
      if (g.conf >= DROP_CONF) {
        for (const ch of g.text) {
          this.word.push(ch);
          this.wordConf.push(g.conf);
        }
        this.wordDone = false;
        this.onPending?.(this.word.join(''), this.wordConf);
        if (this.word.length >= MAX_WORD) this.commitWord();
      }
      this.clearChar();
    }
    if (this.charDone && !this.wordDone && ms >= 5 * u) {
      this.commitWord();
      this.wordDone = true;
    }
  }

  private commitWord() {
    if (!this.word.length) return;
    if (!this.filter || keepWord(this.word, this.wordConf)) {
      this.word.forEach((ch, i) => this.out(ch, this.wordConf[i]));
      this.out(' ', 1);
    }
    this.word = [];
    this.wordConf = [];
    this.onPending?.('', []);
  }

  private out(s: string, conf: number) {
    // no space at the very start or doubled up
    if (s === ' ' && (!this.last || this.last === ' ')) return;
    this.last = s;
    this.emit(s, conf);
  }

  private isBlip(ms: number) {
    return !this.acquiring && ms < BLIP_DITS * this.dit;
  }

  private learnMark(ms: number) {
    if (this.isCarrier(ms) || this.isBlip(ms)) return;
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
    // right after learning the window starts over. hold the learned speed
    // until a few marks are in, a couple of stray blips at the start of the
    // rerun would otherwise set the speed on their own
    if (!this.acquiring && n < 4) return;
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
      // dahs are about 3 dits. a gap much wider than that means the short
      // group is blips from noise or the tail of another station, and the
      // real dits and dahs are both in the long group. split that instead
      if (split && c2 - c1 > Math.log(MAX_DAH_RATIO)) {
        const hiLogs = logs.filter((l) => l >= (c1 + c2) / 2);
        const sub = twoMeans(hiLogs);
        if (sub && sub[1] - sub[0] > Math.log(2) && sub[1] - sub[0] < Math.log(MAX_DAH_RATIO)) [c1, c2] = sub;
      }
    }

    this.split = split;
    if (split) {
      this.dit = clampDit(Math.exp(c1));
      this.dah = Math.max(this.dit * 2, Math.exp(c2));
    } else {
      // only one length seen, work out if they are dits or dahs
      const m = Math.exp(median(logs));
      const g = this.shortSpace();
      const isDah = g !== null ? m > 2 * g : m > (this.dit + this.dah) / 2;
      this.dit = clampDit(isDah ? m / 3 : m);
      this.dah = isDah ? Math.max(m, this.dit * 2) : this.dit * 3;
    }
    this.updateGap();
  }
}
