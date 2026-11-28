import { CallBook, isCallsign } from './callsign';

// a committed word and where it came from
export type Word = { text: string; tone: number; time: number; sure?: boolean };

export type Qso = {
  id: number;
  run: string | null;
  call: string;
  // exchange the run station sent the caller, and what came back
  sent: string;
  rcvd: string;
  start: number;
  end: number | null;
  tone: number;
  done: boolean;
  dupe: boolean;
};

export type Caller = { call: string; tone: number; last: number; count: number };

// two words within this many Hz came from the same station
const SAME_STATION_HZ = 25;
// an open QSO with nothing new for this long gets closed as unfinished
const QSO_TIMEOUT_MS = 30000;
// a word sequence from one station is broken by a pause this long
const SEQ_GAP_MS = 4000;
// callers stay in the pileup list this long after their last call
const PILEUP_MS = 20000;
const RATE_WINDOW_MS = 10 * 60 * 1000;

const RST = /^(5NN|599|5NNN|55N|5N9)$/;
// cut numbers contesters send to save time
const CUT: Record<string, string> = { T: '0', O: '0', A: '1', U: '2', V: '3', E: '5', B: '7', D: '8', N: '9' };

// a zone or serial number, plain or in cut numbers. needs a real digit or to
// be short enough that cut letters are plausible
export function readNumber(word: string): string | null {
  if (/^[0-9]{1,4}$/.test(word)) return word;
  if (!/^[0-9TOAUVEBDN]{1,4}$/.test(word)) return null;
  if (!/[0-9]/.test(word) && word.length > 2) return null;
  return [...word].map((c) => CUT[c] ?? c).join('');
}

// 5NN31 and similar run together into one word
function splitRst(word: string): [string, string] | null {
  const m = /^(5NN|599)([0-9TOAUVEBDN]{1,4})$/.exec(word);
  if (!m) return null;
  const n = readNumber(m[2]);
  return n === null ? null : [m[1], n];
}

type Seq = { words: string[]; last: number };

// Follows a contest pileup from the decoded words. Works out who the run
// station is from CQ TEST and TU, matches each word to a station by its tone,
// and builds up each QSO: the run station sending a caller's call, the
// exchange each way, and the TU that closes it.
export class ContestTracker {
  run: { call: string; tone: number } | null = null;
  qsos: Qso[] = [];
  private callers = new Map<string, Caller>();
  private current: Qso | null = null;
  private seqs = new Map<string, Seq>();
  private nextId = 1;
  private pendingRst = new Map<string, boolean>();
  // every call heard, for fixing ones with the start clipped off
  readonly book = new CallBook();

  constructor(private onChange: () => void = () => {}) {
    this.book.onMerge((from, to) => this.rename(from, to));
  }

  push(w: Word) {
    let text = w.text.toUpperCase();
    if (!text) return;
    // TU and a call run together, TUWH7T
    const glued = /^TU([A-Z0-9/]+)$/.exec(text);
    if (glued && isCallsign(glued[1])) {
      this.push({ ...w, text: 'TU' });
      this.push({ ...w, text: glued[1] });
      return;
    }
    text = this.book.fix(text, w.sure ?? true) ?? text;
    this.expire(w.time);
    const fromRun = this.run !== null && Math.abs(w.tone - this.run.tone) < SAME_STATION_HZ;
    const key = fromRun ? 'run' : `t${Math.round(w.tone / SAME_STATION_HZ)}`;
    const seq = this.seq(key, w.time);
    const prev = seq.words[seq.words.length - 1];
    seq.words.push(text);
    if (seq.words.length > 8) seq.words.shift();

    // CQ TEST WH7T, TEST WH7T, TU WH7T: whoever sends that is running
    // TU WH7T also counts when nobody is known to be running yet, CQ TEST
    // often gets lost in the noise
    const tuRun = prev === 'TU' && (fromRun || this.run === null);
    if (isCallsign(text) && (prev === 'CQ' || prev === 'TEST' || prev === 'DE' || tuRun)) {
      this.setRun(text, w.tone);
      return;
    }
    if (fromRun && this.run && text === this.run.call) return;

    if (fromRun) this.fromRun(text, w);
    else this.fromOther(text, w, key);
    this.onChange();
  }

  // stations calling the run station that have not been worked yet
  pileup(now: number): Caller[] {
    const worked = new Set(this.qsos.filter((q) => q.done && q.run === this.run?.call).map((q) => q.call));
    return [...this.callers.values()]
      .filter((c) => now - c.last < PILEUP_MS && !worked.has(c.call) && c.call !== this.current?.call)
      .sort((a, b) => b.last - a.last);
  }

  // finished QSOs per hour for the run station over the last ten minutes
  rate(now: number): number {
    const n = this.qsos.filter((q) => q.done && q.end !== null && now - q.end < RATE_WINDOW_MS).length;
    return Math.round((n * 3600000) / RATE_WINDOW_MS);
  }

  clear() {
    this.book.clear();
    this.run = null;
    this.qsos = [];
    this.callers.clear();
    this.current = null;
    this.seqs.clear();
    this.pendingRst.clear();
    this.onChange();
  }

  // a call turned out to be a clipped copy of a longer one, E7NW was VE7NW
  private rename(from: string, to: string) {
    for (const q of this.qsos) if (q.call === from) q.call = to;
    if (this.run?.call === from) this.run.call = to;
    const c = this.callers.get(from);
    if (c) {
      this.callers.delete(from);
      const t = this.callers.get(to);
      if (t) {
        t.count += c.count;
        t.last = Math.max(t.last, c.last);
      } else this.callers.set(to, { ...c, call: to });
    }
    // the rename can turn a QSO into a dupe of an earlier one
    const seen = new Set<string>();
    for (const q of this.qsos) {
      const k = `${q.run}|${q.call}`;
      q.dupe = seen.has(k);
      if (q.done) seen.add(k);
    }
    this.onChange();
  }

  private seq(key: string, time: number): Seq {
    let s = this.seqs.get(key);
    if (!s || time - s.last > SEQ_GAP_MS) {
      s = { words: [], last: time };
      this.seqs.set(key, s);
      this.pendingRst.delete(key);
    }
    s.last = time;
    return s;
  }

  private setRun(call: string, tone: number) {
    if (this.run?.call !== call) this.closeCurrent();
    this.run = { call, tone };
    this.callers.delete(call);
    this.onChange();
  }

  private fromRun(text: string, w: Word) {
    if (text === 'TU' || text === 'TNX' || text === 'R') {
      // only closes once the exchange came back. a caller sitting right on
      // the run frequency saying TU 5NN 5 would otherwise close it early
      if (this.current?.rcvd) this.finish(w.time);
      return;
    }
    if (isCallsign(text)) {
      // run station sending a caller's call, that starts a QSO
      if (this.current?.call !== text) {
        this.closeCurrent();
        this.current = this.newQso(text, w);
      }
      return;
    }
    const exch = this.exchange('run', text);
    if (exch) this.takeExchange(exch, true, w.tone);
  }

  private fromOther(text: string, w: Word, key: string) {
    if (isCallsign(text)) {
      const c = this.callers.get(text) ?? { call: text, tone: w.tone, last: 0, count: 0 };
      c.tone = w.tone;
      c.last = w.time;
      c.count++;
      this.callers.set(text, c);
      return;
    }
    const exch = this.exchange(key, text);
    if (exch) this.takeExchange(exch, false, w.tone);
  }

  // callers often sit within a few Hz of the run station, so tone alone can
  // not say who sent an exchange. order does: the run station sends first,
  // the caller answers
  private takeExchange(exch: string, fromRun: boolean, tone: number) {
    const q = this.current;
    if (!q) return;
    if (fromRun && !q.sent) q.sent = exch;
    else if (!q.rcvd && (q.sent || !fromRun)) {
      q.rcvd = exch;
      if (!fromRun) q.tone = tone;
    }
  }

  private finish(time: number) {
    const q = this.current;
    if (!q) return;
    q.done = true;
    q.end = time;
    this.current = null;
  }

  // RST then a number, as one word or two. returns the full exchange once
  // the number shows up
  private exchange(key: string, text: string): string | null {
    const glued = splitRst(text);
    if (glued) {
      this.pendingRst.delete(key);
      return `${glued[0]} ${glued[1]}`;
    }
    if (RST.test(text)) {
      this.pendingRst.set(key, true);
      return null;
    }
    if (this.pendingRst.get(key)) {
      const n = readNumber(text);
      this.pendingRst.delete(key);
      if (n !== null) return `5NN ${n}`;
    }
    return null;
  }

  private newQso(call: string, w: Word): Qso {
    const run = this.run?.call ?? null;
    const dupe = this.qsos.some((q) => q.done && q.call === call && q.run === run);
    const caller = this.callers.get(call);
    const q: Qso = {
      id: this.nextId++,
      run,
      call,
      sent: '',
      rcvd: '',
      start: w.time,
      end: null,
      tone: caller?.tone ?? w.tone,
      done: false,
      dupe,
    };
    this.qsos.push(q);
    return q;
  }

  // both exchanges in counts as done even if the TU got missed. nothing
  // exchanged gets dropped, half done stays as unfinished
  private closeCurrent() {
    const q = this.current;
    if (q && q.sent && q.rcvd) {
      this.finish(q.end ?? q.start);
      return;
    }
    this.current = null;
    if (q && !q.sent && !q.rcvd) this.qsos = this.qsos.filter((x) => x !== q);
  }

  private expire(now: number) {
    if (this.current && now - this.current.start > QSO_TIMEOUT_MS) this.closeCurrent();
  }
}

function pad(n: number, len = 2) {
  return String(n).padStart(len, '0');
}

function field(name: string, value: string) {
  return value ? `<${name}:${value.length}>${value} ` : '';
}

// ADIF log of every finished QSO, marked as heard rather than worked
export function toAdif(qsos: Qso[]): string {
  const head = `Heard log from cw-decoder by VE7TXK\n${field('ADIF_VER', '3.1.4')}${field('PROGRAMID', 'cw-decoder')}<EOH>\n`;
  const rows = qsos
    .filter((q) => q.done)
    .map((q) => {
      const d = new Date(q.start);
      const date = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
      const time = `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
      const [rstSent, stx] = q.sent.split(' ');
      const [rstRcvd, srx] = q.rcvd.split(' ');
      return (
        field('CALL', q.call) +
        field('STATION_CALLSIGN', q.run ?? '') +
        field('QSO_DATE', date) +
        field('TIME_ON', time) +
        field('MODE', 'CW') +
        field('RST_SENT', rstSent ? rstSent.replace('5NN', '599') : '') +
        field('STX_STRING', stx ?? '') +
        field('RST_RCVD', rstRcvd ? rstRcvd.replace('5NN', '599') : '') +
        field('SRX_STRING', srx ?? '') +
        field('SWL', 'Y') +
        field('COMMENT', `${Math.round(q.tone)} Hz audio${q.dupe ? ', dupe' : ''}`) +
        '<EOR>'
      );
    });
  return head + rows.join('\n') + '\n';
}

export function toCsv(qsos: Qso[]): string {
  const rows = [['time_utc', 'run', 'call', 'sent', 'rcvd', 'tone_hz', 'status']];
  for (const q of qsos) {
    rows.push([
      new Date(q.start).toISOString(),
      q.run ?? '',
      q.call,
      q.sent,
      q.rcvd,
      String(Math.round(q.tone)),
      q.done ? (q.dupe ? 'dupe' : 'done') : 'unfinished',
    ]);
  }
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}
