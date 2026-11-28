// Amateur callsign shape: a prefix of one or two characters (letters, or a
// letter and digit either way round), one or two digits, then one to four
// letters. Optional /P, /M, /QRP style suffix.
const CALL = /^(?:[A-Z]{1,2}|[A-Z][0-9]|[0-9][A-Z])[0-9]{1,2}[A-Z]{1,4}(?:\/[A-Z0-9]{1,4})?$/;

// things that fit the shape but are not calls
const NOT_CALLS = new Set(['5NN', '599']);

export function isCallsign(word: string): boolean {
  return CALL.test(word) && !NOT_CALLS.has(word);
}

// Pulls whole words out of a character stream and reports the callsigns.
// A call only counts if every character in it came through with decent
// confidence, so half decoded junk does not end up in the log.
export class CallSpotter {
  private word = '';
  private sure = true;

  constructor(
    private onCall: (call: string) => void,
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
    if (this.word && this.sure && isCallsign(this.word)) this.onCall(this.word);
    this.word = '';
    this.sure = true;
  }
}
