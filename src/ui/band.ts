import type { LaneUpdate } from '../decode/skimmer';
import { WordSplitter } from '../decode/callsign';
import { ContestTracker, toAdif, toCsv, type Qso } from '../decode/contest';
import { countryOf } from '../decode/prefix';
import { beam } from '../decode/geo';
import type { Prefs } from './settings';
import type { Hit } from './alerts';

type LaneState = { id: number; tone: number; wpm: number; learning: boolean; text: string };
// conf is how sure we are the call is real, built up over every copy
type Heard = { call: string; count: number; tone: number; last: number; conf: number };
type Tab = 'band' | 'heard' | 'log';

const LANE_TEXT = 200;
const HEARD_ROWS = 60;
const LOG_ROWS = 200;
// calls stay labelled on the waterfall this long after they were last copied
const LABEL_MS = 45000;
const LABEL_ROWS = 2;
// one copy alone never reads as certain, a call has to come through again
const COPY_WEIGHT = 0.85;
const MAX_CONF = 0.99;
const SAME_TONE_HZ = 30;

function ago(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 10) return 'now';
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`;
}

function clock(t: number): string {
  const d = new Date(t);
  return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function download(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// The side panel. Band lists every other station being decoded, Heard is
// every callsign pulled out of the copy, and Log follows a contest run: who
// is running, who is calling, and each QSO with its exchange.
export class Band {
  private lanes = new Map<number, LaneState>();
  private splitters = new Map<string, WordSplitter>();
  private tones = new Map<string, number>();
  private heard = new Map<string, Heard>();
  private countries = new Set<string>();
  private tracker = new ContestTracker(() => (this.dirty = true));
  private filterCall: string | null = null;
  private tab: Tab = 'heard';
  private lastRender = 0;
  private dirty = true;

  private lanesEl = $<HTMLUListElement>('lanes');
  private lanesEmpty = $('lanesEmpty');
  private heardBody = $<HTMLTableSectionElement>('heard');
  private heardTable = $<HTMLTableElement>('heardTable');
  private heardEmpty = $('heardEmpty');
  private heardCount = $('heardCount');
  private logBody = $<HTMLTableSectionElement>('log');
  private logTable = $<HTMLTableElement>('logTable');
  private logEmpty = $('logEmpty');
  private logCount = $('logCount');
  private runCall = $('runCall');
  private runCountry = $('runCountry');
  private qsoCount = $('qsoCount');
  private rate = $('rate');
  private pileup = $('pileup');
  private logTitle = $('logTitle');
  private labels = $('callLabels');
  private runBeam = $('runBeam');
  private showAll = $<HTMLButtonElement>('showAll');
  private qrz = $<HTMLAnchorElement>('qrz');
  private markers = $('laneMarkers');

  constructor(
    private fMin: number,
    private fMax: number,
    onPick: (hz: number) => void,
    private prefs: Prefs,
    private onHit: (hit: Hit) => void = () => {},
  ) {
    prefs.onChange(() => this.render(performance.now(), true));
    this.labels.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-tone]');
      if (b) onPick(Number(b.dataset.tone));
    });
    this.tracker.book.onMerge((from, to) => {
      const h = this.heard.get(from);
      if (!h) return;
      this.heard.delete(from);
      const t = this.heard.get(to);
      if (t) {
        t.count += h.count;
        t.last = Math.max(t.last, h.last);
        t.conf = Math.min(MAX_CONF, 1 - (1 - t.conf) * (1 - h.conf));
      } else this.heard.set(to, { ...h, call: to });
      if (this.filterCall === from) this.filterCall = to;
      this.dirty = true;
    });
    this.lanesEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-tone]');
      if (b) onPick(Number(b.dataset.tone));
    });
    this.heardBody.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-call]');
      if (b) this.showCall(b.dataset.call!);
    });
    this.logBody.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-call]');
      if (b) this.showCall(b.dataset.call!);
    });
    this.pileup.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-call]');
      if (b) this.showCall(b.dataset.call!);
    });
    for (const t of ['band', 'heard', 'log'] as Tab[]) {
      $(`tab-${t}`).addEventListener('click', () => this.setTab(t));
    }
    $('tablist').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const order: Tab[] = ['heard', 'band', 'log'];
      const i = order.indexOf(this.tab);
      const next = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
      this.setTab(next);
      $(`tab-${next}`).focus();
    });
    this.showAll.addEventListener('click', () => {
      this.filterCall = null;
      this.render(performance.now(), true);
    });
    $('clearHeard').addEventListener('click', () => {
      this.heard.clear();
      this.countries.clear();
      this.render(performance.now(), true);
    });
    $('clearLog').addEventListener('click', () => {
      this.tracker.clear();
      this.filterCall = null;
      this.render(performance.now(), true);
    });
    $('exportAdif').addEventListener('click', () => download(`cw-log-${stamp()}.adi`, toAdif(this.tracker.qsos), 'text/plain'));
    $('exportCsv').addEventListener('click', () => download(`cw-log-${stamp()}.csv`, toCsv(this.tracker.qsos), 'text/csv'));
  }

  // text committed by the main decoder
  main(text: string, conf: number[], tone: number | null) {
    if (tone !== null) this.feed('main', text, conf, tone);
  }

  lanesUpdate(updates: LaneUpdate[]) {
    const seen = new Set<number>();
    for (const u of updates) {
      seen.add(u.id);
      let l = this.lanes.get(u.id);
      if (!l) {
        l = { id: u.id, tone: u.tone, wpm: u.wpm, learning: u.learning, text: '' };
        this.lanes.set(u.id, l);
        this.dirty = true;
      }
      if (l.learning !== u.learning || Math.round(l.wpm) !== Math.round(u.wpm)) this.dirty = true;
      l.wpm = u.wpm;
      l.learning = u.learning;
      if (u.text) {
        l.text = (l.text + u.text).slice(-LANE_TEXT);
        this.feed(`lane${u.id}`, u.text, u.conf, u.tone);
        this.dirty = true;
      }
    }
    for (const id of [...this.lanes.keys()]) {
      if (seen.has(id)) continue;
      this.lanes.delete(id);
      this.splitters.delete(`lane${id}`);
      this.dirty = true;
    }
  }

  // jump to the log for one callsign, every QSO it was part of
  showCall(call: string) {
    this.filterCall = call;
    this.setTab('log');
  }

  // a best guess at what is going on, in plain words, for the plain english tab
  summary(): string {
    const now = Date.now();
    const t = this.tracker;
    const run = t.run;
    const where = (c: string) => {
      const country = countryOf(c);
      return country ? `${c} in ${country}` : c;
    };
    if (run) {
      const done = t.qsos.filter((q) => q.done && q.run === run.call);
      const open = t.qsos.filter((q) => !q.done && q.run === run.call).slice(-1)[0];
      const calling = t.pileup(now).slice(0, 4).map((c) => c.call);
      let s = `Looks like a contest. ${where(run.call)} is calling CQ and working whoever answers.`;
      if (done.length) s += ` ${done.length} contact${done.length === 1 ? '' : 's'} heard so far, the last with ${where(done[done.length - 1].call)}.`;
      if (open) s += ` Working ${where(open.call)} right now.`;
      if (calling.length) s += ` Still calling: ${calling.join(', ')}.`;
      return s;
    }
    const heard = [...this.heard.values()].sort((a, b) => b.last - a.last).slice(0, 4);
    if (heard.length) return `Stations heard so far: ${heard.map((h) => where(h.call)).join(', ')}.`;
    return '';
  }

  // the known calls, so the copy on screen can point at the right one
  resolveCall(word: string): string | null {
    return this.tracker.book.fix(word, false);
  }

  reset() {
    this.lanes.clear();
    this.splitters.clear();
    this.render(performance.now(), true);
  }

  render(now: number, force = false) {
    // the time columns tick over even when nothing new came in
    if (!force && !this.dirty && now - this.lastRender < 5000) return;
    if (!force && now - this.lastRender < 250) return;
    this.lastRender = now;
    this.dirty = false;
    this.renderLanes();
    this.renderHeard();
    this.renderLog();
    this.renderLabels();
  }

  private setTab(t: Tab) {
    this.tab = t;
    for (const x of ['band', 'heard', 'log'] as Tab[]) {
      const on = x === t;
      $(`tab-${x}`).setAttribute('aria-selected', String(on));
      $(`tab-${x}`).tabIndex = on ? 0 : -1;
      $(`panel-${x}`).hidden = !on;
    }
    this.render(performance.now(), true);
  }

  private feed(key: string, text: string, conf: number[], tone: number) {
    this.tones.set(key, tone);
    let s = this.splitters.get(key);
    if (!s) {
      s = new WordSplitter((word, sure, conf) => {
        const t = this.tones.get(key) ?? tone;
        // the contest log takes unsure words too, an exchange is often
        // just good enough. it also fixes calls with the start clipped off
        this.tracker.push({ text: word, tone: t, time: Date.now(), sure });
        const call = this.tracker.book.fix(word, false);
        if (sure && call) this.addCall(call, t, conf);
      });
      this.splitters.set(key, s);
    }
    s.push(text, conf);
  }

  private addCall(call: string, tone: number, conf: number) {
    const country = countryOf(call);
    if (country && !this.countries.has(country)) {
      // the first call ever copied does not count as a new one, nothing to compare to
      if (this.countries.size > 0 && this.prefs.value.newCountry) this.onHit({ call, country, tone, why: 'country' });
      this.countries.add(country);
    }
    if (this.prefs.watchList().some((re) => re.test(call))) this.onHit({ call, country, tone, why: 'watch' });
    const h = this.heard.get(call) ?? { call, count: 0, tone, last: 0, conf: 0 };
    h.count++;
    // each clean copy is more evidence, two decent ones beat one great one
    h.conf = Math.min(MAX_CONF, 1 - (1 - h.conf) * (1 - conf * COPY_WEIGHT));
    h.tone = tone;
    h.last = Date.now();
    this.heard.set(call, h);
    this.dirty = true;
  }

  private callButton(call: string, cls = 'call-link') {
    const b = el('button', cls, call);
    b.type = 'button';
    b.dataset.call = call;
    b.title = `Show every QSO with ${call}`;
    return b;
  }

  private renderLanes() {
    const lanes = [...this.lanes.values()].sort((a, b) => a.tone - b.tone);
    this.lanesEmpty.hidden = lanes.length > 0;
    this.lanesEl.replaceChildren(
      ...lanes.map((l) => {
        const li = el('li');
        const b = el('button', 'lane');
        b.type = 'button';
        b.dataset.tone = String(Math.round(l.tone));
        b.setAttribute('aria-label', `Follow the station at ${Math.round(l.tone)} Hz`);
        const head = el('span', 'lane-head');
        head.append(
          el('span', 'lane-tone', `${Math.round(l.tone)} Hz`),
          el('span', 'lane-wpm', l.learning ? 'learning speed' : `${Math.round(l.wpm)} wpm`),
        );
        const text = el('span', 'lane-text');
        const t = l.text.trim();
        if (t) text.append(el('span', undefined, t.slice(-60)));
        b.append(head, text);
        li.append(b);
        return li;
      }),
    );
    this.markers.replaceChildren(
      ...lanes.map((l) => {
        const m = el('div', 'lane-marker');
        m.style.left = `${((l.tone - this.fMin) / (this.fMax - this.fMin)) * 100}%`;
        return m;
      }),
    );
  }

  // skimmer style call labels along the top of the waterfall, at the tone
  // each call was copied on. ones that would overlap drop to a second row
  private renderLabels() {
    const now = Date.now();
    const span = this.fMax - this.fMin;
    // callers pile up on the same tone, only the latest one there gets a label
    const latest: Heard[] = [];
    for (const h of [...this.heard.values()].sort((a, b) => b.last - a.last)) {
      if (now - h.last >= LABEL_MS || h.tone < this.fMin || h.tone > this.fMax) continue;
      if (latest.some((o) => Math.abs(o.tone - h.tone) < SAME_TONE_HZ)) continue;
      latest.push(h);
    }
    const recent = latest.sort((a, b) => a.tone - b.tone);
    // about how much of the width one label takes
    const wide = 0.09;
    const rows: number[] = [];
    this.labels.replaceChildren(
      ...recent.map((h) => {
        const x = (h.tone - this.fMin) / span;
        let row = rows.findIndex((end) => end < x - wide / 2);
        if (row < 0) {
          // out of room, this one waits for a gap
          if (rows.length >= LABEL_ROWS) return null;
          row = rows.length;
          rows.push(0);
        }
        rows[row] = x + wide / 2;
        const b = el('button', 'call-label', h.call);
        b.type = 'button';
        b.dataset.tone = String(Math.round(h.tone));
        b.title = `Follow ${h.call} at ${Math.round(h.tone)} Hz`;
        b.style.left = `${x * 100}%`;
        b.style.top = `${row * 1.6 + 0.3}rem`;
        b.style.opacity = String(Math.max(0.35, 1 - (now - h.last) / LABEL_MS));
        return b;
      }).filter((b): b is HTMLButtonElement => b !== null),
    );
  }

  private renderHeard() {
    const all = [...this.heard.values()];
    this.heardCount.textContent = all.length ? String(all.length) : '';
    const rows = all.sort((a, b) => b.last - a.last).slice(0, HEARD_ROWS);
    const any = rows.length > 0;
    this.heardTable.hidden = !any;
    this.heardEmpty.hidden = any;
    $('clearHeard').hidden = !any;
    if (this.tab !== 'heard') return;
    const now = Date.now();
    const home = this.prefs.home();
    this.heardBody.replaceChildren(
      ...rows.map((h) => {
        const tr = el('tr');
        const call = el('td');
        call.append(this.callButton(h.call));
        const where = el('td', 'country', countryOf(h.call) ?? '');
        const b = beam(h.call, home);
        if (b) where.append(el('span', 'beam', b));
        const pct = Math.round(h.conf * 100);
        const conf = el('td', `conf ${pct >= 80 ? 'hi' : pct >= 60 ? 'mid' : 'lo'}`, `${pct}%`);
        conf.title = `${pct}% sure this call is real, from ${h.count} cop${h.count === 1 ? 'y' : 'ies'}`;
        tr.append(call, where, conf, el('td', undefined, String(h.count)), el('td', undefined, ago(now - h.last)));
        return tr;
      }),
    );
  }

  private renderLog() {
    const now = Date.now();
    const t = this.tracker;
    const done = t.qsos.filter((q) => q.done);
    this.logCount.textContent = done.length ? String(done.length) : '';
    if (this.tab !== 'log') return;

    const run = t.run;
    this.runCall.textContent = run ? run.call : 'Nobody yet';
    this.runCountry.textContent = run ? (countryOf(run.call) ?? '') : '';
    this.runBeam.textContent = run ? beam(run.call, this.prefs.home()) : '';
    const runDone = done.filter((q) => q.run === run?.call).length;
    this.qsoCount.textContent = `${runDone} QSO${runDone === 1 ? '' : 's'}`;
    this.rate.textContent = `${t.rate(now)} an hour`;

    const calling = t.pileup(now);
    this.pileup.replaceChildren(
      ...(calling.length ? calling.slice(0, 12).map((c) => this.callButton(c.call, 'chip')) : [el('span', 'side-empty', 'Nobody right now')]),
    );

    const f = this.filterCall;
    const list = (f ? t.qsos.filter((q) => q.call === f || q.run === f) : t.qsos).slice(-LOG_ROWS).reverse();
    this.logTitle.textContent = f ? `QSOs with ${f}` : 'QSOs';
    this.showAll.hidden = !f;
    this.qrz.hidden = !f;
    if (f) {
      this.qrz.href = `https://www.qrz.com/db/${encodeURIComponent(f)}`;
      const c = countryOf(f);
      this.qrz.textContent = c ? `${c}, look up on QRZ` : 'Look up on QRZ';
    }
    this.logTable.hidden = list.length === 0;
    this.logEmpty.hidden = list.length > 0;
    this.logEmpty.textContent = f ? `No QSOs with ${f} yet.` : 'QSOs show up here once a run station starts working callers.';
    this.logBody.replaceChildren(...list.map((q) => this.logRow(q, f)));
  }

  private logRow(q: Qso, f: string | null) {
    const tr = el('tr');
    if (!q.done) tr.className = 'open';
    const call = el('td');
    // filtered on the caller, show who worked them instead
    const shown = f && q.call === f && q.run ? q.run : q.call;
    call.append(this.callButton(shown));
    if (q.dupe) call.append(el('span', 'tag', 'dupe'));
    if (!q.done) call.append(el('span', 'tag', 'open'));
    tr.append(el('td', 'time', clock(q.start)), call, el('td', undefined, q.sent.replace('5NN ', '')), el('td', undefined, q.rcvd.replace('5NN ', '')));
    return tr;
  }
}
