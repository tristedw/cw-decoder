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

  constructor(
    private onWord: (word: string, sure: boolean) => void,
    private minConf = 0.6,
  ) {}

  push(text: string, conf: number[]) {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === ' ') {
        this.finish();
        continue;
      }
      this.word += ch;
      if ((conf[i] ?? 1) < this.minConf) this.sure = false;
    }
  }

  finish() {
    if (this.word) this.onWord(this.word, this.sure);
    this.word = '';
    this.sure = true;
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
