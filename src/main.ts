import '@fontsource/poppins/latin-400.css';
import '@fontsource/poppins/latin-500.css';
import '@fontsource/poppins/latin-600.css';
import './style.css';
import { Engine } from './audio/engine';
import { listInputs } from './audio/devices';
import { encodeWav } from './audio/wav';
import { Waterfall } from './ui/waterfall';
import { Scope } from './ui/scope';
import { Band } from './ui/band';
import { isCallsign } from './decode/callsign';
import { Prefs, bindSettings } from './ui/settings';
import { Alerter } from './ui/alerts';
import { Translator } from './ui/translate';
import type { Update } from './worklet/messages';

const F_MIN = 200;
const F_MAX = 1400;
const METER_FLOOR_DB = -60;
const MAX_TEXT = 20000;
const READOUT_MS = 150;
const UNDO_MS = 8000;
// characters under this confidence show dimmed
const LOW_CONF = 0.6;
const DEVICE_KEY = 'cw.device';
const FILTER_KEY = 'cw.filter';
const SCROLL_KEY = 'cw.scroll';
// this close to the bottom counts as reading the latest
const NEAR_BOTTOM_PX = 48;

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode or storage off, settings just do not stick
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const deviceSel = $<HTMLSelectElement>('device');
const runBtn = $<HTMLButtonElement>('run');
const saveBtn = $<HTMLButtonElement>('save');
const recordBtn = $<HTMLButtonElement>('record');
const recordText = $<HTMLSpanElement>('recordText');
const openBtn = $<HTMLButtonElement>('open');
const fileInput = $<HTMLInputElement>('file');
const stateEl = $<HTMLParagraphElement>('state');
const stateText = $<HTMLSpanElement>('stateText');
const toneLabel = $<HTMLElement>('toneLabel');
const toneVal = $<HTMLElement>('toneVal');
const wpmVal = $<HTMLElement>('wpmVal');
const snrVal = $<HTMLElement>('snrVal');
const status = $<HTMLParagraphElement>('status');
const decodedEl = $<HTMLSpanElement>('decoded');
const pendingEl = $<HTMLSpanElement>('pending');
const filterChk = $<HTMLInputElement>('filter');
const scrollChk = $<HTMLInputElement>('autoscroll');
const textBox = $<HTMLDivElement>('text');
const cursor = $<HTMLSpanElement>('cursor');
const empty = $<HTMLDivElement>('empty');
const savedMsg = $<HTMLParagraphElement>('saved');
const undoBox = $<HTMLParagraphElement>('undoBox');
const undoBtn = $<HTMLButtonElement>('undo');
const copyBtn = $<HTMLButtonElement>('copy');
const clearBtn = $<HTMLButtonElement>('clear');
const tuneHint = $<HTMLParagraphElement>('tuneHint');
const autoBtn = $<HTMLButtonElement>('auto');
const axis = $<HTMLDivElement>('axis');
const fall = $<HTMLDivElement>('fall');
const marker = $<HTMLDivElement>('marker');
const rmsBar = $<HTMLDivElement>('rms');
const peakTick = $<HTMLDivElement>('peak');
const levelText = $<HTMLParagraphElement>('levelText');

const waterfall = new Waterfall($<HTMLCanvasElement>('waterfall'), F_MIN, F_MAX);
const scope = new Scope($<HTMLCanvasElement>('scope'));
const prefs = new Prefs();
bindSettings(prefs);
const alerter = new Alerter(prefs, (hz) => tuneTo(hz));
const band = new Band(F_MIN, F_MAX, (hz) => tuneTo(hz), prefs, (hit) => alerter.fire(hit));
const translator = new Translator(() => band.summary(), () => scrollChk.checked);

// live copy or the plain english version of it
function setReaderTab(t: 'live' | 'plain') {
  for (const x of ['live', 'plain'] as const) {
    const on = x === t;
    $(`tab-${x}`).setAttribute('aria-selected', String(on));
    $(`tab-${x}`).tabIndex = on ? 0 : -1;
    $(`panel-${x}`).hidden = !on;
  }
  translator.setVisible(t === 'plain');
}
$('tab-live').addEventListener('click', () => setReaderTab('live'));
$('tab-plain').addEventListener('click', () => setReaderTab('plain'));
$('readerTabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const next = $('tab-live').getAttribute('aria-selected') === 'true' ? 'plain' : 'live';
  setReaderTab(next);
  $(`tab-${next}`).focus();
});

let engine: Engine | null = null;
let running = false;
let raf = 0;
let freq = new Float32Array(0);
let time = new Float32Array(0);
let peakHold = METER_FLOOR_DB;
let lastReadout = 0;
let decoded = '';
let cleared = '';
let clearedNodes: Node[] = [];
let heard = false;
let undoTimer = 0;
let stats: Update | null = null;
let keyDown = false;
let shownPattern = '';
let recording = false;
let recStarted = 0;
let recTimer = 0;

async function getEngine(): Promise<Engine> {
  if (!engine) {
    engine = await Engine.create();
    engine.onUpdate = onUpdate;
    engine.send({ type: 'filter', on: filterChk.checked });
  }
  await engine.ctx.resume();
  return engine;
}

function onUpdate(u: Update) {
  if (u.text) {
    appendText(u.text, u.conf);
    band.main(u.text, u.conf, u.tone);
    translator.push(u.text, u.conf, u.tone);
  }
  const pending = showPending(u.pending, u.pendingConf) ? u.pending : '';
  if (pendingEl.textContent !== pending) {
    pendingEl.textContent = pending;
    stick();
  }
  band.lanesUpdate(u.lanes);
  scope.push(u.env, u.thr, u.key);
  if (u.key.length) keyDown = u.key[u.key.length - 1] === 1;
  stats = u;
  drawCursor();
}

// Auto scroll keeps the newest copy in view. Scrolling up to read back
// pauses it, and getting back to the bottom picks it up again
let followLive = true;
const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
function stick() {
  if (scrollChk.checked && followLive) textBox.scrollTop = textBox.scrollHeight;
}
textBox.addEventListener('scroll', () => (followLive = nearBottom(textBox)), { passive: true });
scrollChk.checked = stored(SCROLL_KEY) !== '0';
scrollChk.addEventListener('change', () => {
  store(SCROLL_KEY, scrollChk.checked ? '1' : '0');
  if (!scrollChk.checked) return;
  followLive = true;
  stick();
  translator.jumpToEnd();
});

// the word still coming in. with noise hidden, a lone E or T or a run of
// them is held back, noise flickers those in and out all the time
function showPending(word: string, conf: number[]): boolean {
  if (!word || !filterChk.checked) return !!word;
  if (/^[ETI]+$/.test(word) && word.length < 4) return false;
  const mean = conf.reduce((a, b) => a + b, 0) / Math.max(1, conf.length);
  return mean >= LOW_CONF;
}

function render() {
  empty.hidden = decoded.length > 0 || running;
}

// sure characters go in as plain text, unsure ones in a dimmed span. runs of
// the same kind share a node
// adds one character, sure ones as plain text and unsure ones dimmed. runs
// of the same kind share a node
function appendChar(ch: string, low: boolean) {
  const last = decodedEl.lastChild;
  const lastLow = last instanceof HTMLElement && last.classList.contains('low');
  const lastText = last instanceof Text;
  if (low && lastLow) last.textContent += ch;
  else if (!low && lastText) last.textContent += ch;
  else if (low) {
    const span = document.createElement('span');
    span.className = 'low';
    span.textContent = ch;
    decodedEl.append(span);
  } else decodedEl.append(document.createTextNode(ch));
  decoded += ch;
}

// callsigns copied cleanly become links to their QSOs in the log
function appendText(s: string, conf: number[]) {
  const re = /[^ ]+| /g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const tok = m[0];
    if (tok === ' ') {
      if (decoded && !decoded.endsWith(' ')) appendChar(' ', false);
      continue;
    }
    const c = conf.slice(m.index, m.index + tok.length);
    const sure = c.every((v) => (v ?? 1) >= LOW_CONF);
    if (sure && isCallsign(tok)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'call-word';
      b.dataset.call = tok;
      b.textContent = tok;
      decodedEl.append(b);
      decoded += tok;
      continue;
    }
    for (let i = 0; i < tok.length; i++) appendChar(tok[i], (c[i] ?? 1) < LOW_CONF);
  }
  trimText();
  render();
  stick();
}

function trimText() {
  while (decoded.length > MAX_TEXT && decodedEl.firstChild) {
    const n = decodedEl.firstChild;
    decoded = decoded.slice(n.textContent?.length ?? 0);
    n.remove();
  }
}

// shows the dits and dahs of the character coming in, and the key state
function drawCursor() {
  cursor.classList.toggle('key', running && keyDown);
  const p = running ? (stats?.pattern ?? '') : '';
  if (p === shownPattern) return;
  shownPattern = p;
  cursor.replaceChildren(
    ...[...p].map((c) => {
      const i = document.createElement('i');
      i.className = c === '.' ? 'dit' : 'dah';
      return i;
    }),
  );
}

function buildAxis() {
  for (let f = F_MIN; f <= F_MAX; f += 200) {
    const tick = document.createElement('span');
    tick.textContent = f === F_MAX ? `${f} Hz` : String(f);
    tick.style.left = `${((f - F_MIN) / (F_MAX - F_MIN)) * 100}%`;
    axis.append(tick);
  }
}

async function fillDevices(current?: string) {
  const inputs = await listInputs();
  if (!inputs.length) return;
  deviceSel.replaceChildren(
    ...inputs.map((d, i) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Input ${i + 1}`;
      return opt;
    }),
  );
  if (current) deviceSel.value = current;
}

function showError(msg: string) {
  status.textContent = msg;
  status.hidden = false;
}

function describeError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError') {
    return 'Mic access is blocked. Allow it for this page in the browser site settings, then press Start again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'That input is not available any more. Pick another one and press Start.';
  }
  return `Could not open the input. ${err instanceof Error ? err.message : ''}`.trim();
}

// what is feeding the decoder right now
let source: 'mic' | 'file' = 'mic';
let fileName = '';

async function openFile(file: File) {
  status.hidden = true;
  if (recording) await stopRecording();
  try {
    const e = await getEngine();
    const buf = await e.decodeFile(file);
    e.useBuffer(buf);
    e.onEnded = () => {
      stop();
      savedMsg.textContent = `Finished ${fileName}`;
    };
  } catch {
    showError(`Could not read ${file.name}. Try a WAV, MP3 or M4A file.`);
    stop();
    return;
  }
  source = 'file';
  fileName = file.name;
  setRunning(true);
  savedMsg.textContent = `Playing ${fileName}`;
}

async function start() {
  status.hidden = true;
  source = 'mic';
  try {
    const e = await getEngine();
    const id = await e.useMic(deviceSel.value || undefined);
    // some phones will not turn their voice filtering off, and it softens CW
    if (e.processed) savedMsg.textContent = 'This browser kept its voice filtering on, so weak signals may not come through. On iPhone, set Mic Mode to Standard in Control Center.';
    await fillDevices(id);
    if (id) store(DEVICE_KEY, id);
  } catch (err) {
    showError(describeError(err));
    stop();
    return;
  }
  setRunning(true);
}

function stop() {
  if (recording) void stopRecording();
  engine?.detach();
  setRunning(false);
}

function setRunning(on: boolean) {
  running = on;
  runBtn.textContent = on ? 'Stop' : 'Start';
  runBtn.classList.toggle('running', on);
  if (on) heard = true;
  // the last 60 s stays around after a stop so it can still be saved
  saveBtn.disabled = !heard;
  cancelAnimationFrame(raf);
  stats = null;
  keyDown = false;
  render();
  drawCursor();

  if (!on) {
    pendingEl.textContent = '';
    band.reset();
    marker.hidden = true;
    rmsBar.style.width = '0%';
    peakTick.style.left = '0%';
    levelText.textContent = 'Input level';
    levelText.classList.remove('clip');
    updateReadouts();
    return;
  }

  const a = engine!.analyser;
  freq = new Float32Array(a.frequencyBinCount);
  time = new Float32Array(a.fftSize);
  peakHold = METER_FLOOR_DB;
  waterfall.clear();
  scope.clear();
  loop();
}

function toDb(x: number): number {
  return 20 * Math.log10(Math.max(x, 1e-6));
}

function meterPct(db: number): number {
  return Math.min(100, Math.max(0, ((db - METER_FLOOR_DB) / -METER_FLOOR_DB) * 100));
}

function updateMeter(slow: boolean) {
  let peak = 0;
  let sq = 0;
  for (let i = 0; i < time.length; i++) {
    const s = time[i];
    peak = Math.max(peak, Math.abs(s));
    sq += s * s;
  }
  peakHold = Math.max(toDb(peak), peakHold - 0.4);
  rmsBar.style.width = `${meterPct(toDb(Math.sqrt(sq / time.length)))}%`;
  peakTick.style.left = `${meterPct(peakHold)}%`;

  if (!slow) return;
  const clipping = peakHold > -0.5;
  levelText.classList.toggle('clip', clipping);
  if (clipping) levelText.textContent = 'Input level: clipping, turn the radio down';
  else if (peakHold < -50) levelText.textContent = 'Input level: very quiet, turn the radio up or move closer';
  else levelText.textContent = `Input level: peak ${peakHold.toFixed(0)} dB`;
}

type State = 'off' | 'searching' | 'learning' | 'decoding' | 'waiting';

const STATE_TEXT: Record<State, string> = {
  off: 'Stopped',
  searching: 'Looking for a tone',
  learning: 'Learning speed',
  decoding: 'Decoding',
  waiting: 'Waiting for signal',
};

function currentState(): State {
  if (!running) return 'off';
  const s = stats;
  if (!s || s.tone === null) return 'searching';
  if (!s.open) return 'waiting';
  return s.acquiring ? 'learning' : 'decoding';
}

function updateReadouts() {
  const st = currentState();
  stateEl.dataset.state = st;
  stateText.textContent = STATE_TEXT[st];

  const s = stats;
  if (!s || s.tone === null) {
    marker.hidden = true;
    toneLabel.textContent = 'Tone';
    toneVal.textContent = '--';
    wpmVal.textContent = '--';
    snrVal.textContent = '--';
    autoBtn.hidden = !s || s.auto;
    tuneHint.hidden = !autoBtn.hidden;
    return;
  }
  marker.hidden = false;
  marker.style.left = `${((s.tone - F_MIN) / (F_MAX - F_MIN)) * 100}%`;
  toneLabel.textContent = s.auto ? 'Tone' : 'Tone, locked';
  toneVal.textContent = `${Math.round(s.tone)} Hz`;
  wpmVal.textContent = s.acquiring ? '--' : `${Math.round(s.wpm)} wpm`;
  snrVal.textContent = s.open ? `${Math.max(0, Math.round(s.snrDb))} dB` : '--';
  autoBtn.hidden = s.auto;
  tuneHint.hidden = !s.auto;
}

function loop() {
  if (!engine || !running) return;
  const now = performance.now();
  const slow = now - lastReadout >= READOUT_MS;
  const a = engine.analyser;
  a.getFloatFrequencyData(freq);
  a.getFloatTimeDomainData(time);
  waterfall.push(freq, engine.sampleRate / a.fftSize);
  updateMeter(slow);
  scope.draw();
  if (slow) {
    updateReadouts();
    lastReadout = now;
  }
  band.render(now);
  translator.render();
  raf = requestAnimationFrame(loop);
}

function tuneTo(hz: number) {
  engine?.send({ type: 'tone', hz: Math.min(F_MAX - 20, Math.max(F_MIN + 20, hz)) });
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// saves into ./samples through the dev server, falls back to a download
async function storeWav(samples: Float32Array, sampleRate: number) {
  if (!samples.length) return;
  const name = `cw-${stamp()}.wav`;
  const blob = encodeWav(samples, sampleRate);
  const secs = Math.round(samples.length / sampleRate);
  try {
    // only the local dev server can write into the project, the hosted
    // site always downloads
    if (!import.meta.env.DEV) throw new Error('not dev');
    const res = await fetch(`/api/samples?name=${name}`, { method: 'POST', body: blob });
    if (!res.ok) throw new Error(String(res.status));
    const { path } = (await res.json()) as { path: string };
    savedMsg.textContent = `Saved ${secs} s to ${path}`;
  } catch {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    savedMsg.textContent = `Saved ${secs} s to Downloads as ${name}`;
  }
}

async function saveSample() {
  if (!engine) return;
  saveBtn.disabled = true;
  savedMsg.textContent = 'Saving';
  const samples = await engine.dump();
  saveBtn.disabled = false;
  await storeWav(samples, engine.sampleRate);
}

function showRecordTime() {
  const s = Math.floor((performance.now() - recStarted) / 1000);
  recordText.textContent = `Stop ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// one click: opens the input if it is not already running and starts recording
async function startRecording() {
  // recording is for the radio, so a file playing gets swapped for the mic
  if (!running || source === 'file') await start();
  if (!running || !engine) return;
  engine.record();
  recording = true;
  recStarted = performance.now();
  recordBtn.classList.add('on');
  showRecordTime();
  recTimer = window.setInterval(showRecordTime, 250);
  savedMsg.textContent = 'Recording';
}

async function stopRecording() {
  if (!recording || !engine) return;
  recording = false;
  clearInterval(recTimer);
  recordBtn.classList.remove('on');
  recordText.textContent = 'Record';
  savedMsg.textContent = 'Saving';
  const samples = await engine.stopRecord();
  await storeWav(samples, engine.sampleRate);
}

openBtn.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) void openFile(f);
  fileInput.value = '';
});

// drop a recording anywhere on the page
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const f = e.dataTransfer?.files[0];
  if (f) void openFile(f);
});

runBtn.addEventListener('click', () => {
  if (running) stop();
  else void start();
});

saveBtn.addEventListener('click', () => void saveSample());

recordBtn.addEventListener('click', () => {
  if (recording) void stopRecording();
  else void startRecording();
});

deviceSel.addEventListener('change', () => {
  if (running) void start();
});

fall.addEventListener('click', (e) => {
  if (!running) return;
  const r = fall.getBoundingClientRect();
  tuneTo(F_MIN + ((e.clientX - r.left) / r.width) * (F_MAX - F_MIN));
});

fall.addEventListener('keydown', (e) => {
  if (!running || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  e.preventDefault();
  const step = e.shiftKey ? 50 : 10;
  tuneTo((stats?.tone ?? 600) + (e.key === 'ArrowLeft' ? -step : step));
});

autoBtn.addEventListener('click', () => engine?.send({ type: 'tone', hz: null }));

decodedEl.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-call]');
  if (b) band.showCall(band.resolveCall(b.dataset.call!) ?? b.dataset.call!);
});

filterChk.addEventListener('change', () => {
  store(FILTER_KEY, filterChk.checked ? '1' : '0');
  engine?.send({ type: 'filter', on: filterChk.checked });
});

copyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(decoded.trim());
    copyBtn.textContent = 'Copied';
  } catch {
    copyBtn.textContent = 'Copy failed';
  }
  setTimeout(() => (copyBtn.textContent = 'Copy'), 1500);
});

clearBtn.addEventListener('click', () => {
  translator.clear();
  if (!decoded) return;
  cleared = decoded;
  clearedNodes = [...decodedEl.childNodes];
  decodedEl.replaceChildren();
  decoded = '';
  render();
  undoBox.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = window.setTimeout(() => {
    undoBox.hidden = true;
    cleared = '';
    clearedNodes = [];
  }, UNDO_MS);
});

undoBtn.addEventListener('click', () => {
  translator.undo();
  decodedEl.prepend(...clearedNodes);
  decoded = cleared + decoded;
  trimText();
  cleared = '';
  clearedNodes = [];
  undoBox.hidden = true;
  clearTimeout(undoTimer);
  render();
});

navigator.mediaDevices?.addEventListener('devicechange', () => void fillDevices(deviceSel.value));

buildAxis();
render();
updateReadouts();
if (!navigator.mediaDevices?.getUserMedia) {
  showError('This browser cannot capture audio here. Open the page on localhost or https.');
  runBtn.disabled = true;
} else {
  // labels only show once permission was granted before, fill what we can
  void fillDevices(stored(DEVICE_KEY) ?? undefined);
  filterChk.checked = stored(FILTER_KEY) !== '0';
}

// offline support once built, the dev server rebuilds on every change so it
// stays out of the way there
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // no offline mode, the page still works
    });
  });
}
