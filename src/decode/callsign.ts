// Amateur callsign shape: a prefix of one or two characters (letters, or a
// letter and digit either way round), one or two digits, then one to four
// letters. Optional /P, /M, /QRP style suffix.
const CALL = /^(?:[A-Z]{1,2}|[A-Z][0-9]|[0-9][A-Z])[0-9]{1,2}[A-Z]{1,4}(?:\/[A-Z0-9]{1,4})?$/;

// things that fit the shape but are not calls
const NOT_CALLS = new Set(['5NN', '599']);

export function isCallsign(word: string): boolean {
  return CALL.test(word) && !NOT_CALLS.has(word);
}

// Splits a character stream into whole words. A word counts as sure only if
// every character in it came through with decent confidence.
export class WordSplitter {
  private word = '';
  private sure = true;
  private confSum = 0;

  constructor(
    private onWord: (word: string, sure: boolean, conf: number) => void,
    private minConf = 0.6,
  ) {}

  push(text: string, conf: number[]) {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === ' ') {
        this.finish();
        continue;
      }
      const c = conf[i] ?? 1;
      this.word += ch;
      this.confSum += c;
      if (c < this.minConf) this.sure = false;
    }
  }

  finish() {
    if (this.word) this.onWord(this.word, this.sure, this.confSum / this.word.length);
    this.word = '';
    this.sure = true;
    this.confSum = 0;
  }
}

// Reports the callsigns in a character stream. Half decoded junk does not
// count, every character has to be sure.
export class CallSpotter {
  private words: WordSplitter;

  constructor(onCall: (call: string) => void, minConf = 0.6) {
    this.words = new WordSplitter((w, sure) => {
      if (sure && isCallsign(w)) onCall(w);
    }, minConf);
  }

  push(text: string, conf: number[]) {
    this.words.push(text, conf);
  }

  finish() {
    this.words.finish();
  }
}

// A stray E or T in front of a call, EVE7NW. Happens when the decoder picks
// up the tail of another station right before the caller starts.
export function unglue(word: string): string | null {
  if (isCallsign(word)) return null;
  for (let n = 1; n <= 2; n++) {
    const head = word.slice(0, n);
    const rest = word.slice(n);
    if (/^[ETI]+$/.test(head) && rest.length >= 5 && isCallsign(rest)) return rest;
  }
  return null;
}

const SWAP_MIN_HEARD = 3;

// Calls heard on the band, used to fix copies of them that came through with
// the first character lost or mangled. A caller who starts right as someone
// else stops often loses the first dit or two, so VE7NW turns up as E7NW or
// XE7NW. Once the whole call has been copied cleanly, the broken copies get
// pointed at it.
export class CallBook {
  private calls = new Map<string, number>();
  private aliases = new Map<string, string>();
  private listeners: ((from: string, to: string) => void)[] = [];

  // called when a broken call turns out to be part of a longer one
  onMerge(fn: (from: string, to: string) => void) {
    this.listeners.push(fn);
  }

  has(call: string) {
    return this.calls.has(call);
  }

  // The call this word stands for, or null if it is not a call. Sure words
  // get remembered. Unsure ones can also have their first character swapped
  // to match a known call.
  fix(word: string, sure = true): string | null {
    const w = word.toUpperCase();
    const known = this.match(w, sure);
    if (known) {
      if (sure) this.calls.set(known, (this.calls.get(known) ?? 0) + 1);
      return known;
    }
    const call = isCallsign(w) ? w : unglue(w);
    if (!call) return null;
    if (sure) this.add(call);
    return call;
  }

  clear() {
    this.calls.clear();
    this.aliases.clear();
  }

  private match(w: string, sure: boolean): string | null {
    const a = this.aliases.get(w);
    if (a) return a;
    if (this.calls.has(w)) return w;
    if (w.length < 4) return null;
    let best: string | null = null;
    let count = 0;
    for (const k of this.calls.keys()) {
      const hit =
        // first character lost
        k.slice(1) === w ||
        // junk in front, EVE7NW
        (w.length > k.length && w.length - k.length <= 2 && w.endsWith(k) && k.length >= 5) ||
        // first character came out wrong. a clean copy only gets swapped
        // when the known call has been heard a few times, K1ABC and W1ABC
        // can both be on the air
        (k.length === w.length &&
          k.length >= 5 &&
          k.slice(1) === w.slice(1) &&
          (!sure || (this.calls.get(k) ?? 0) >= SWAP_MIN_HEARD));
      if (hit) {
        best = k;
        count++;
      }
    }
    return count === 1 ? best : null;
  }

  private add(call: string) {
    this.calls.set(call, (this.calls.get(call) ?? 0) + 1);
    // shorter calls heard earlier that were really this one with the start cut off
    for (const s of [...this.calls.keys()]) {
      if (s === call || s.length < 4) continue;
      if (call.length - s.length >= 1 && call.length - s.length <= 2 && call.endsWith(s)) {
        this.calls.set(call, (this.calls.get(call) ?? 0) + (this.calls.get(s) ?? 0));
        this.calls.delete(s);
        this.aliases.set(s, call);
        for (const [from, to] of this.aliases) if (to === s) this.aliases.set(from, call);
        for (const fn of this.listeners) fn(s, call);
      }
    }
  }
}
