import './style.css';
import { Engine } from './audio/engine';
import { listInputs } from './audio/devices';
import { encodeWav } from './audio/wav';
import { Waterfall } from './ui/waterfall';
import { Scope } from './ui/scope';
import type { Update } from './worklet/messages';

const F_MIN = 200;
const F_MAX = 1400;
const METER_FLOOR_DB = -60;
const MAX_TEXT = 20000;
const READOUT_MS = 150;
const UNDO_MS = 8000;
// characters under this confidence show dimmed
const LOW_CONF = 0.6;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const deviceSel = $<HTMLSelectElement>('device');
const runBtn = $<HTMLButtonElement>('run');
const saveBtn = $<HTMLButtonElement>('save');
const recordBtn = $<HTMLButtonElement>('record');
const recordText = $<HTMLSpanElement>('recordText');
const stateEl = $<HTMLParagraphElement>('state');
const stateText = $<HTMLSpanElement>('stateText');
const toneLabel = $<HTMLElement>('toneLabel');
const toneVal = $<HTMLElement>('toneVal');
const wpmVal = $<HTMLElement>('wpmVal');
const snrVal = $<HTMLElement>('snrVal');
const status = $<HTMLParagraphElement>('status');
const decodedEl = $<HTMLSpanElement>('decoded');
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
  }
  await engine.ctx.resume();
  return engine;
}

function onUpdate(u: Update) {
  if (u.text) appendText(u.text, u.conf);
  scope.push(u.env, u.thr, u.key);
  if (u.key.length) keyDown = u.key[u.key.length - 1] === 1;
  stats = u;
  drawCursor();
}

function render() {
  empty.hidden = decoded.length > 0 || running;
}

// sure characters go in as plain text, unsure ones in a dimmed span. runs of
// the same kind share a node
function appendText(s: string, conf: number[]) {
  const atBottom = textBox.scrollHeight - textBox.scrollTop - textBox.clientHeight < 32;
  for (let i = 0; i < s.length; i++) {
    const low = s[i] !== ' ' && (conf[i] ?? 1) < LOW_CONF;
    const last = decodedEl.lastChild;
    const lastLow = last instanceof HTMLElement;
    if (last && lastLow === low) last.textContent += s[i];
    else if (low) {
      const span = document.createElement('span');
      span.className = 'low';
      span.textContent = s[i];
      decodedEl.append(span);
    } else decodedEl.append(document.createTextNode(s[i]));
  }
  decoded += s;
  trimText();
  render();
  if (atBottom) textBox.scrollTop = textBox.scrollHeight;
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

async function start() {
  status.hidden = true;
  try {
    const e = await getEngine();
    const id = await e.useMic(deviceSel.value || undefined);
    await fillDevices(id);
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
  if (!running) await start();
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
  void fillDevices();
}
