import { decodeChar, keepWord, likelyWord, splitPoint, type Element } from './charDecoder';

const WINDOW = 24;
const LEARN_MARKS = 8;
// marks to wait after a speed did not hold up before trying again
const RETRY_MARKS = 4;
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
// how far off a dit or dah a mark can be, and an inside gap off one unit,
// and still count as fitting. how many to look back over, how many before
// judging at all, and the share that has to fit
const RHYTHM_MARK_SLACK = 1.35;
const RHYTHM_GAP_SLACK = 1.8;
const RHYTHM_WINDOW = 24;
const RHYTHM_MIN_SEEN = 8;
const RHYTHM_MIN = 0.6;
const RHYTHM_MIN_LIKELY = 0.5;
// fit this poor over the window means the speed itself changed
const SPEED_JUMP_RHYTHM = 0.35;
const TAPE_MAX = 200;
const SPEED_JUMP_SEEN = 8;
// a word gap is 7 units and a letter gap 3, noise smears marks into the
// gaps and shortens them, so the split sits a little under halfway
const WORD_GAP_UNITS = 5;
const SPEED_JUMP_MARKS = 6;
// what counts as a clean station: keying that fits this well, letters this
// sure on average lately, and the word itself at least this sure
const CLEAN_RHYTHM = 0.85;
const CLEAN_CONF = 0.7;
const CLEAN_WORD_CONF = 0.65;
const CLEAN_RATE = 0.1;
const CLEAN_SINGLE_CONF = 0.8;
const BLIP_COUNT_CONF = 0.6;
const BLIP_COUNT_DITS = 0.2;
// over about 40 wpm
const FAST_DIT_MS = 30;
const FAST_RHYTHM_MIN = 0.7;
const FAST_CONF_MIN = 0.6;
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

  // the speed came from a burst that has already ended, not from a station
  // still sending
  burstDone = false;
  private learnedFrom = { marks: [] as number[], spaces: [] as number[], split: false };
  private waitMarks = 0;
  private gapKnown = false;
  private marks: number[] = [];
  private spaces: number[] = [];
  private split = false;
  private els: Element[] = [];
  private gaps: number[] = [];
  private word: string[] = [];
  private wordConf: number[] = [];
  // whether each recent mark and inside gap landed near a dit, dah or one
  // unit, 1 or 0. real keying lands there nearly every time, a fading
  // carrier, a hum or someone talking lands all over the place
  private recent: { ms: number; gap: boolean }[] = [];
  // marks and spaces since the last word that went out, to decode again at
  // the right speed when the speed jumps
  private tape: { ms: number; mark: boolean; q: number }[] = [];
  private replaying = false;
  // running average of letter confidence for the station, how clean it is
  private cleanConf = 0;
  private replayAt = 0;
  private replayEmitted = -1;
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
    this.recent = [];
    this.tape = [];
    this.cleanConf = 0;
    if (this.last && this.last !== ' ') this.out(' ', 1);
    this.acquiring = true;
    this.clearStats();
    this.waitMarks = 0;
    this.gapKnown = false;
    this.clearChar();
    this.wordDone = true;
  }

  // the speed just learned did not hold up, keep learning
  unlearn() {
    this.acquiring = true;
    // carry on from the marks it had, a few more before trying again
    this.marks = this.learnedFrom.marks;
    this.spaces = this.learnedFrom.spaces;
    this.split = this.learnedFrom.split;
    this.waitMarks = RETRY_MARKS;
    this.recent = [];
    this.tape = [];
  }

  // speed worked out from a longer stretch of audio than the marks here
  // cover. the stats start over from it, the next few marks fine tune it
  forceSpeed(dit: number, dah: number, gap: number) {
    this.dit = clampDit(dit);
    this.dah = Math.max(this.dit * 2, dah);
    this.gap = gap;
    this.gapKnown = true;
    this.marks = [];
    this.spaces = [];
    this.recent = [];
  }

  // quality is how strong the mark was next to the station level, 0 to 1
  mark(ms: number, quality = 1) {
    // weak junk does not get to teach the speed
    if (quality >= DROP_CONF) this.learnMark(ms);
    // marks heard while learning count toward the rhythm too, judged once
    // the speed is known
    if (this.acquiring && quality >= DROP_CONF) this.keep(ms, false);
    if (this.acquiring) {
      if (this.waitMarks > 0) {
        if (quality >= DROP_CONF) this.waitMarks--;
        return;
      }
      if (this.marks.length >= LEARN_MARKS || (this.split && this.marks.length >= 4)) {
        this.burstDone = false;
        this.learned();
      }
      return;
    }
    this.record(ms, true, quality);
    // a clean mark well short of a dit is a blip at this speed, but a run
    // of them means the speed learned is too slow, so they count against
    // the rhythm and feed the speed jump
    const blip = this.isBlip(ms);
    if (quality >= DROP_CONF && (!blip || (quality >= BLIP_COUNT_CONF && ms >= BLIP_COUNT_DITS * this.dit))) {
      this.keep(ms, false);
      if (this.checkSpeedJump()) {
        this.replay();
        return;
      }
    }
    this.applyMark(ms, quality);
  }

  // The operator changed speed, or a different station took over at a new
  // one. Recent marks stop fitting the speed in use but still split cleanly
  // into dits and dahs of their own, so switch straight to that speed
  // instead of creeping toward it over a dozen garbled characters.
  private checkSpeedJump(): boolean {
    if (this.replaying || this.recent.length < SPEED_JUMP_SEEN || this.rhythm >= SPEED_JUMP_RHYTHM) return false;
    // judge the new speed only from what came after the last good word,
    // the window behind that still holds marks at the old speed
    const logs = this.tape
      .filter((e) => e.mark && e.q >= DROP_CONF)
      .map((e) => Math.log(e.ms))
      .sort((a, b) => a - b);
    if (logs.length < SPEED_JUMP_MARKS) return false;
    const sub = twoMeans(logs);
    if (!sub || sub[1] - sub[0] < Math.log(2) || sub[1] - sub[0] > Math.log(MAX_DAH_RATIO)) return false;
    const dit = clampDit(Math.exp(sub[0]));
    if (Math.abs(Math.log(dit / this.dit)) < Math.log(1.3)) return false;
    this.dit = dit;
    this.dah = Math.exp(sub[1]);
    const gaps = this.tape.filter((e) => !e.mark && e.ms < 2 * dit).map((e) => e.ms);
    this.gap = gaps.length >= 3 ? median(gaps) : dit;
    this.gapKnown = true;
    // the stats the speed is tracked from start over from the new marks,
    // or the old ones drag it straight back
    this.marks = this.tape.filter((e) => e.mark && e.q >= DROP_CONF).map((e) => e.ms);
    this.spaces = this.tape.filter((e) => !e.mark).map((e) => e.ms);
    return true;
  }

  private record(ms: number, mark: boolean, q: number) {
    if (this.replaying) return;
    this.tape.push({ ms, mark, q });
    if (this.tape.length > TAPE_MAX) this.tape.shift();
  }

  // everything since the last word that went out, decoded over at the new
  // speed. the last mark that tipped it is already on the tape
  private replay() {
    const tape = this.tape;
    this.tape = [];
    this.word = [];
    this.wordConf = [];
    this.clearChar();
    this.wordDone = true;
    this.recent = [];
    this.replaying = true;
    this.replayEmitted = -1;
    for (let i = 0; i < tape.length; i++) {
      const e = tape[i];
      this.replayAt = i;
      if (e.mark) {
        this.keep(e.ms, false);
        this.applyMark(e.ms, e.q);
      } else {
        if (!this.charDone && this.els.length && e.ms < 2 * this.unit) {
          this.gaps.push(e.ms);
          this.keep(e.ms, true);
        }
        this.applySpace(e.ms);
      }
    }
    this.replaying = false;
    // only what has not gone out yet stays on the tape, or the next jump
    // would print it all over again
    this.tape = tape.slice(this.replayEmitted + 1).slice(-TAPE_MAX);
  }

  private keep(ms: number, gap: boolean) {
    this.recent.push({ ms, gap });
    if (this.recent.length > RHYTHM_WINDOW) this.recent.shift();
  }

  // share of recent marks and gaps that fit the station's timing, judged
  // against the speed as it stands now so a speed change does not count
  // against it. gaps inside a character run about a dit long, flicker on a
  // swelling tone makes them far shorter than any mark
  get rhythm() {
    const lm = Math.log(RHYTHM_MARK_SLACK);
    const lg = Math.log(RHYTHM_GAP_SLACK);
    let ok = 0;
    let seen = 0;
    for (const e of this.recent) {
      // gaps between letters and words can be any length, only the ones
      // inside a letter say anything
      if (e.gap && e.ms >= 2 * this.dit) continue;
      seen++;
      if (e.gap) ok += Math.abs(Math.log(e.ms / this.dit)) < lg ? 1 : 0;
      else ok += Math.min(Math.abs(Math.log(e.ms / this.dit)), Math.abs(Math.log(e.ms / this.dah))) < lm ? 1 : 0;
    }
    return seen < RHYTHM_MIN_SEEN ? 1 : ok / seen;
  }

  // a space that just ended
  space(ms: number) {
    this.learnSpace(ms);
    if (this.acquiring) {
      this.keep(ms, true);
      return;
    }
    // a gap inside a character, kept for working out bad patterns
    this.record(ms, false, 1);
    if (!this.charDone && this.els.length && ms < 2 * this.unit) {
      this.gaps.push(ms);
      this.keep(ms, true);
    }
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
        if (this.marks.length >= MIN_BURST) {
          this.burstDone = true;
          this.learned();
        }
        else if (this.marks.length) this.clearStats();
      }
      return;
    }
    this.applySpace(ms);
    if (ms > RELEARN_MS && this.marks.length) {
      this.acquiring = true;
      this.clearStats();
      this.recent = [];
      this.tape = [];
      this.onRelearn?.();
    }
  }

  private learned() {
    this.acquiring = false;
    this.learnedFrom = { marks: this.marks, spaces: this.spaces, split: this.split };
    this.waitMarks = 0;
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
    if (this.charDone && !this.wordDone && ms >= WORD_GAP_UNITS * u) {
      this.commitWord();
      this.wordDone = true;
    }
  }

  private commitWord() {
    if (!this.word.length) return;
    const cut = splitPoint(this.word.join(''));
    if (cut) {
      const rest = this.word.slice(cut);
      const restConf = this.wordConf.slice(cut);
      this.word = this.word.slice(0, cut);
      this.wordConf = this.wordConf.slice(0, cut);
      this.commitWord();
      this.word = rest;
      this.wordConf = restConf;
    }
    for (const c of this.wordConf) this.cleanConf += (c - this.cleanConf) * CLEAN_RATE;
    // a word only counts when the keying around it looks like keying
    // words that are clearly meant get more slack, the keying right after
    // learning a speed is not settled yet
    const r = this.rhythm;
    let rhythmOk = r >= RHYTHM_MIN || (r >= RHYTHM_MIN_LIKELY && likelyWord(this.word.join('')));
    // flicker on noise learns very high speeds, so up there the keying has
    // to fit well and the letters come through clean
    if (this.dit < FAST_DIT_MS) {
      const mean = this.wordConf.reduce((a, b) => a + b, 0) / Math.max(1, this.wordConf.length);
      rhythmOk = rhythmOk && r >= FAST_RHYTHM_MIN && mean >= FAST_CONF_MIN;
    }
    // a station coming through clean with steady keying is trusted with the
    // short words noise usually makes, I, A, IS, SAME. the filter is there
    // for the junk, not for real copy
    const mean = this.wordConf.reduce((a, b) => a + b, 0) / Math.max(1, this.wordConf.length);
    const w = this.word.join('');
    // lone letters stay on the normal rules, apart from I and A sent clean
    const shapeOk = w.length >= 2 || ((w === 'I' || w === 'A') && mean >= CLEAN_SINGLE_CONF);
    const trusted =
      rhythmOk && shapeOk && r >= CLEAN_RHYTHM && this.cleanConf >= CLEAN_CONF && mean >= CLEAN_WORD_CONF && !w.includes('*');
    if (!this.filter || (rhythmOk && (trusted || keepWord(this.word, this.wordConf)))) {
      this.word.forEach((ch, i) => this.out(ch, this.wordConf[i]));
      this.out(' ', 1);
      if (!this.replaying) this.tape = [];
      else this.replayEmitted = this.replayAt;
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
    // shorter than any dit there is, a blip of noise through the short
    // filter used for learning
    if (this.isCarrier(ms) || this.isBlip(ms) || ms < MIN_DIT * 0.75) return;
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
        // still too far apart to be one station's dits and dahs, most likely
        // a couple of noise blips next to real marks. not a split to learn
        // a speed from yet, wait for more marks
        else if (this.acquiring) split = false;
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
