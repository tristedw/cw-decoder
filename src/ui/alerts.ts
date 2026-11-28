import type { Prefs } from './settings';

// the same call does not alert again inside this window
const REPEAT_MS = 5 * 60 * 1000;
const TOAST_MS = 10000;
const MAX_TOASTS = 4;
// well above the 300 to 1200 Hz the decoder searches, so the chirp coming
// out of the speaker into the mic never decodes as CW
const BEEP_HZ = 1900;

export type Hit = { call: string; country: string | null; tone: number; why: 'watch' | 'country' };

// Pops up a note when a watched call or a new country turns up, with an
// optional chirp and a system notification when the tab is in the back.
export class Alerter {
  private last = new Map<string, number>();
  private box = document.getElementById('toasts') as HTMLDivElement;
  private ctx: AudioContext | null = null;

  constructor(
    private prefs: Prefs,
    onFollow: (hz: number) => void,
  ) {
    this.box.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-tone]');
      if (!b) return;
      onFollow(Number(b.dataset.tone));
      b.closest('.toast')?.remove();
    });
  }

  fire(hit: Hit) {
    const now = Date.now();
    if (now - (this.last.get(hit.call) ?? -Infinity) < REPEAT_MS) return;
    this.last.set(hit.call, now);

    const title = hit.why === 'country' ? `New country, ${hit.country}` : `${hit.call} is on`;
    const detail = hit.why === 'country' ? `${hit.call} at ${Math.round(hit.tone)} Hz` : `${hit.country ? `${hit.country}, ` : ''}${Math.round(hit.tone)} Hz`;

    const t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    const text = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = title;
    text.append(strong, document.createElement('br'), detail);
    const follow = document.createElement('button');
    follow.type = 'button';
    follow.className = 'link small';
    follow.dataset.tone = String(Math.round(hit.tone));
    follow.textContent = 'Follow';
    t.append(text, follow);
    this.box.prepend(t);
    while (this.box.children.length > MAX_TOASTS) this.box.lastElementChild?.remove();
    setTimeout(() => t.remove(), TOAST_MS);

    if (this.prefs.value.sound) this.beep();
    if (this.prefs.value.notify && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, { body: detail, tag: `cw-${hit.call}`, icon: './icon-192.png' });
      } catch {
        // some mobile browsers only allow notifications from a service worker
      }
    }
  }

  private beep() {
    try {
      this.ctx ??= new AudioContext();
      const c = this.ctx;
      const t0 = c.currentTime + 0.01;
      for (const at of [0, 0.12]) {
        const o = c.createOscillator();
        const g = c.createGain();
        o.frequency.value = BEEP_HZ;
        g.gain.setValueAtTime(0, t0 + at);
        g.gain.linearRampToValueAtTime(0.15, t0 + at + 0.005);
        g.gain.linearRampToValueAtTime(0, t0 + at + 0.07);
        o.connect(g).connect(c.destination);
        o.start(t0 + at);
        o.stop(t0 + at + 0.08);
      }
    } catch {
      // no audio output, the toast is enough
    }
  }
}
