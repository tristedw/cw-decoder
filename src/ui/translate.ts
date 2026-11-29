import { WordSplitter } from '../decode/callsign';
import { meaning, type Meaning } from '../decode/glossary';

type Word = { raw: string; sure: boolean; m: Meaning };
type Line = { tone: number; start: number; last: number; words: Word[]; el?: HTMLLIElement; stale: boolean };

// a new line starts when the tone moves this far, or after a pause this long
const SAME_TONE_HZ = 30;
const PAUSE_MS = 2500;
const MAX_LINES = 150;

function clock(t: number) {
  const d = new Date(t);
  return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

// The plain English tab. Takes the same copy as the live view, splits it
// into lines by who is sending, and swaps the shorthand for what it means.
// Each swapped word explains itself on hover, focus or tap.
export class Translator {
  private lines: Line[] = [];
  private cleared: Line[] = [];
  private tone = 0;
  private words: WordSplitter;
  private dirty = false;
  private visible = false;
  private list = document.getElementById('plainLines') as HTMLOListElement;
  private empty = document.getElementById('plainEmpty') as HTMLParagraphElement;
  private summaryEl = document.getElementById('plainSummary') as HTMLParagraphElement;
  private tip = document.getElementById('termTip') as HTMLDivElement;
  private box = document.getElementById('plain') as HTMLDivElement;
  private pinned: HTMLElement | null = null;

  // whether to keep the newest line in view, and whether the reader is
  // down at the bottom to want that
  private follow = true;

  constructor(
    private summary: () => string,
    private autoScroll: () => boolean = () => true,
  ) {
    this.box.addEventListener(
      'scroll',
      () => (this.follow = this.box.scrollHeight - this.box.scrollTop - this.box.clientHeight < 48),
      { passive: true },
    );
    this.words = new WordSplitter((w, sure) => this.add(w, sure));
    this.list.addEventListener('mouseover', (e) => this.hover(e.target as HTMLElement));
    this.list.addEventListener('mouseout', () => {
      if (!this.pinned) this.hide();
    });
    this.list.addEventListener('focusin', (e) => this.hover(e.target as HTMLElement));
    this.list.addEventListener('focusout', () => {
      this.pinned = null;
      this.hide();
    });
    // touch screens have no hover, a tap pins it until the next tap
    this.list.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('.term');
      if (!t) return;
      if (this.pinned === t) {
        this.pinned = null;
        this.hide();
      } else {
        this.pinned = t;
        this.show(t);
      }
    });
    this.box.addEventListener('scroll', () => this.hide(), { passive: true });
  }

  push(text: string, conf: number[], tone: number | null) {
    if (tone !== null) this.tone = tone;
    this.words.push(text, conf);
  }

  jumpToEnd() {
    this.follow = true;
    this.box.scrollTop = this.box.scrollHeight;
  }

  setVisible(on: boolean) {
    this.visible = on;
    if (on) this.render(true);
    else this.hide();
  }

  clear() {
    this.cleared = this.lines;
    this.lines = [];
    this.dirty = true;
    this.render(true);
  }

  // brings back what the last clear took away, ahead of anything since
  undo() {
    this.lines = [...this.cleared, ...this.lines].slice(-MAX_LINES);
    for (const l of this.lines) l.stale = true;
    this.cleared = [];
    this.dirty = true;
    this.render(true);
  }

  render(force = false) {
    if (!this.visible || (!this.dirty && !force)) return;
    this.dirty = false;
    this.summaryEl.textContent = this.summary();
    this.empty.hidden = this.lines.length > 0;
    // only lines that changed get rebuilt, so a word being hovered or
    // focused in an older line stays put
    if (force) this.list.replaceChildren();
    while (this.list.firstElementChild && !this.lines.some((l) => l.el === this.list.firstElementChild)) this.list.firstElementChild.remove();
    for (const l of this.lines) {
      if (l.el && !l.stale && !force) continue;
      const li = this.lineEl(l);
      if (l.el && l.el.parentNode === this.list) l.el.replaceWith(li);
      else this.list.append(li);
      l.el = li;
      l.stale = false;
    }
    if (this.follow && this.autoScroll()) this.box.scrollTop = this.box.scrollHeight;
    if (this.pinned && !this.pinned.isConnected) {
      this.pinned = null;
      this.hide();
    }
  }

  private add(raw: string, sure: boolean) {
    const now = Date.now();
    let line = this.lines[this.lines.length - 1];
    if (!line || Math.abs(line.tone - this.tone) > SAME_TONE_HZ || now - line.last > PAUSE_MS) {
      line = { tone: this.tone, start: now, last: now, words: [], stale: true };
      this.lines.push(line);
      if (this.lines.length > MAX_LINES) this.lines.shift();
    }
    const prev = line.words[line.words.length - 1]?.raw ?? '';
    line.words.push({ raw, sure, m: meaning(raw, prev) });
    line.last = now;
    line.stale = true;
    this.dirty = true;
  }

  private lineEl(l: Line) {
    const li = document.createElement('li');
    const meta = document.createElement('span');
    meta.className = 'plain-meta';
    meta.textContent = `${clock(l.start)}  ${Math.round(l.tone)} Hz`;
    const text = document.createElement('p');
    l.words.forEach((w, i) => {
      if (i > 0) text.append(' ');
      if (w.m.kind === 'plain' || !w.m.why) {
        const s = document.createElement('span');
        if (!w.sure) s.className = 'low';
        s.textContent = w.raw;
        text.append(s);
        return;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `term ${w.m.kind}${w.sure ? '' : ' low'}`;
      b.textContent = w.m.say;
      b.dataset.raw = w.raw;
      b.dataset.why = w.m.why;
      b.setAttribute('aria-label', `${w.m.say}, sent as ${w.raw}. ${w.m.why}`);
      text.append(b);
    });
    li.append(meta, text);
    return li;
  }

  private hover(el: HTMLElement) {
    const t = el.closest<HTMLElement>('.term');
    if (t) this.show(t);
  }

  private show(t: HTMLElement) {
    const raw = t.dataset.raw ?? '';
    this.tip.replaceChildren();
    const head = document.createElement('strong');
    head.textContent = raw === t.textContent ? raw : `${raw} means ${t.textContent}`;
    const body = document.createElement('span');
    body.textContent = t.dataset.why ?? '';
    this.tip.append(head, body);
    this.tip.hidden = false;
    const r = t.getBoundingClientRect();
    const w = this.tip.offsetWidth;
    const left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2));
    const below = r.bottom + 8 + this.tip.offsetHeight < window.innerHeight;
    this.tip.style.left = `${left}px`;
    this.tip.style.top = below ? `${r.bottom + 6}px` : `${r.top - this.tip.offsetHeight - 6}px`;
  }

  private hide() {
    this.tip.hidden = true;
  }
}
