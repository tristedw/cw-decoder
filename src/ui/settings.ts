import { gridToLatLon } from '../decode/geo';

export type Settings = {
  // your Maidenhead locator, for beam headings
  grid: string;
  // calls to watch for, VE7NW or prefixes with a star, VE7*
  watch: string;
  newCountry: boolean;
  sound: boolean;
  notify: boolean;
};

const KEY = 'cw.settings';
const DEFAULTS: Settings = { grid: '', watch: '', newCountry: false, sound: false, notify: false };

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    // bad json or storage off, start fresh
  }
  return { ...DEFAULTS };
}

export class Prefs {
  value = load();
  private listeners: (() => void)[] = [];

  onChange(fn: () => void) {
    this.listeners.push(fn);
  }

  set(patch: Partial<Settings>) {
    this.value = { ...this.value, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      // settings just do not stick
    }
    for (const fn of this.listeners) fn();
  }

  home(): [number, number] | null {
    return gridToLatLon(this.value.grid);
  }

  // the watch list as patterns, VE7* matches any call starting VE7
  watchList(): RegExp[] {
    return this.value.watch
      .toUpperCase()
      .split(/[\s,]+/)
      .filter((w) => /^[A-Z0-9/*]+$/.test(w))
      .map((w) => new RegExp(`^${w.replace(/\//g, '\\/').replace(/\*/g, '[A-Z0-9/]*')}$`));
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// wires the settings popover to the prefs
export function bindSettings(prefs: Prefs) {
  const btn = $<HTMLButtonElement>('settingsBtn');
  const pop = $<HTMLDivElement>('settings');
  const grid = $<HTMLInputElement>('setGrid');
  const gridMsg = $<HTMLParagraphElement>('gridMsg');
  const watch = $<HTMLInputElement>('setWatch');
  const newCountry = $<HTMLInputElement>('setNew');
  const sound = $<HTMLInputElement>('setSound');
  const notify = $<HTMLInputElement>('setNotify');

  const fill = () => {
    const v = prefs.value;
    grid.value = v.grid;
    watch.value = v.watch;
    newCountry.checked = v.newCountry;
    sound.checked = v.sound;
    notify.checked = v.notify;
    gridMsg.hidden = !v.grid || prefs.home() !== null;
  };
  fill();

  const backdrop = $<HTMLDivElement>('settingsBackdrop');
  const done = $<HTMLButtonElement>('settingsDone');
  const open = (on: boolean) => {
    pop.hidden = !on;
    backdrop.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
    document.body.classList.toggle('sheet-open', on);
    // on a phone focusing the field pops the keyboard over the sheet, so
    // only jump to it with a mouse
    if (on && matchMedia('(pointer: fine)').matches) grid.focus();
    if (!on) btn.focus({ preventScroll: true });
  };
  btn.addEventListener('click', () => open(pop.hidden));
  done.addEventListener('click', () => open(false));
  // a tap on the dimmed page closes it. scrolling or swiping inside the
  // sheet does not, the old outside pointerdown check closed it on any swipe
  backdrop.addEventListener('click', () => open(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) open(false);
  });

  grid.addEventListener('input', () => {
    const g = grid.value.trim().toUpperCase();
    prefs.set({ grid: g });
    gridMsg.hidden = !g || prefs.home() !== null;
  });
  watch.addEventListener('input', () => prefs.set({ watch: watch.value }));
  newCountry.addEventListener('change', () => prefs.set({ newCountry: newCountry.checked }));
  sound.addEventListener('change', () => prefs.set({ sound: sound.checked }));
  notify.addEventListener('change', async () => {
    if (notify.checked && 'Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission();
    }
    const ok = 'Notification' in window && Notification.permission === 'granted';
    if (notify.checked && !ok) notify.checked = false;
    prefs.set({ notify: notify.checked });
  });
}
