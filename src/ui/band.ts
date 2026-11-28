import type { LaneUpdate } from '../decode/skimmer';
import { CallSpotter } from '../decode/callsign';

type LaneState = { id: number; tone: number; wpm: number; learning: boolean; text: string };
type Heard = { call: string; count: number; tone: number; last: number };

const LANE_TEXT = 200;
const HEARD_ROWS = 40;

function ago(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 10) return 'now';
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`;
}

// The side panel: every other station being decoded, and a log of the
// callsigns pulled out of everything that gets copied.
export class Band {
  private lanes = new Map<number, LaneState>();
  private spotters = new Map<string, CallSpotter>();
  private tones = new Map<string, number>();
  private heard = new Map<string, Heard>();
  private lastRender = 0;
  private dirty = true;

  constructor(
    private els: {
      lanes: HTMLUListElement;
      lanesEmpty: HTMLElement;
      heard: HTMLTableSectionElement;
      heardTable: HTMLTableElement;
      heardEmpty: HTMLElement;
      clearHeard: HTMLButtonElement;
      markers: HTMLElement;
    },
    private fMin: number,
    private fMax: number,
    onPick: (hz: number) => void,
  ) {
    els.lanes.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-tone]');
      if (b) onPick(Number(b.dataset.tone));
    });
    els.clearHeard.addEventListener('click', () => {
      this.heard.clear();
      this.dirty = true;
      this.render(performance.now(), true);
    });
  }

  // text committed by the main decoder
  main(text: string, conf: number[], tone: number | null) {
    if (tone !== null) this.spot('main', text, conf, tone);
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
        this.spot(`lane${u.id}`, u.text, u.conf, u.tone);
        this.dirty = true;
      }
    }
    for (const id of [...this.lanes.keys()]) {
      if (seen.has(id)) continue;
      this.lanes.delete(id);
      this.spotters.delete(`lane${id}`);
      this.dirty = true;
    }
  }

  reset() {
    this.lanes.clear();
    this.spotters.clear();
    this.dirty = true;
    this.render(performance.now(), true);
  }

  render(now: number, force = false) {
    // the last heard column ticks over even when nothing new came in
    if (!force && !this.dirty && now - this.lastRender < 5000) return;
    if (!force && now - this.lastRender < 250) return;
    this.lastRender = now;
    this.dirty = false;
    this.renderLanes();
    this.renderHeard();
  }

  private spot(key: string, text: string, conf: number[], tone: number) {
    this.tones.set(key, tone);
    let s = this.spotters.get(key);
    if (!s) {
      s = new CallSpotter((call) => this.addCall(call, this.tones.get(key) ?? tone));
      this.spotters.set(key, s);
    }
    s.push(text, conf);
  }

  private addCall(call: string, tone: number) {
    const h = this.heard.get(call) ?? { call, count: 0, tone, last: 0 };
    h.count++;
    h.tone = tone;
    h.last = Date.now();
    this.heard.set(call, h);
    this.dirty = true;
  }

  private renderLanes() {
    const lanes = [...this.lanes.values()].sort((a, b) => a.tone - b.tone);
    this.els.lanesEmpty.hidden = lanes.length > 0;
    this.els.lanes.replaceChildren(
      ...lanes.map((l) => {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lane';
        b.dataset.tone = String(Math.round(l.tone));
        b.setAttribute('aria-label', `Follow the station at ${Math.round(l.tone)} Hz`);
        const head = document.createElement('span');
        head.className = 'lane-head';
        const tone = document.createElement('span');
        tone.className = 'lane-tone';
        tone.textContent = `${Math.round(l.tone)} Hz`;
        const wpm = document.createElement('span');
        wpm.className = 'lane-wpm';
        wpm.textContent = l.learning ? 'learning speed' : `${Math.round(l.wpm)} wpm`;
        head.append(tone, wpm);
        const text = document.createElement('span');
        text.className = 'lane-text';
        const t = l.text.trim();
        if (t) {
          const inner = document.createElement('span');
          inner.textContent = t.slice(-60);
          text.append(inner);
        }
        b.append(head, text);
        li.append(b);
        return li;
      }),
    );

    this.els.markers.replaceChildren(
      ...lanes.map((l) => {
        const m = document.createElement('div');
        m.className = 'lane-marker';
        m.style.left = `${((l.tone - this.fMin) / (this.fMax - this.fMin)) * 100}%`;
        return m;
      }),
    );
  }

  private renderHeard() {
    const rows = [...this.heard.values()].sort((a, b) => b.last - a.last).slice(0, HEARD_ROWS);
    const any = rows.length > 0;
    this.els.heardTable.hidden = !any;
    this.els.heardEmpty.hidden = any;
    this.els.clearHeard.hidden = !any;
    const now = Date.now();
    this.els.heard.replaceChildren(
      ...rows.map((h) => {
        const tr = document.createElement('tr');
        const call = document.createElement('td');
        const a = document.createElement('a');
        a.href = `https://www.qrz.com/db/${encodeURIComponent(h.call)}`;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = h.call;
        a.title = `Look up ${h.call} on QRZ`;
        call.append(a);
        const cells = [String(h.count), `${Math.round(h.tone)} Hz`, ago(now - h.last)].map((v) => {
          const td = document.createElement('td');
          td.textContent = v;
          return td;
        });
        tr.append(call, ...cells);
        return tr;
      }),
    );
  }
}
