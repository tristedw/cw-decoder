import { CwDecoder } from '../decode/decoder';
import { Skimmer } from '../decode/skimmer';
import type { Dump, ToWorklet, Update } from './messages';

// the worklet globals are not in the DOM typings
type ProcessorBase = new () => { readonly port: MessagePort };
const scope = globalThis as unknown as {
  sampleRate: number;
  AudioWorkletProcessor: ProcessorBase;
  registerProcessor(name: string, ctor: unknown): void;
};

const POST_EVERY_S = 0.033;
// raw input kept so a stretch of real audio can be saved for testing
const KEEP_S = 60;
// longest a recording can run
const RECORD_MAX_S = 300;

class CwProcessor extends scope.AudioWorkletProcessor {
  private dec: CwDecoder;
  private skim = new Skimmer(scope.sampleRate);
  private text = '';
  private conf: number[] = [];
  private pending = '';
  private pendingConf: number[] = [];
  private env: number[] = [];
  private thr: number[] = [];
  private key: number[] = [];
  private samples = 0;
  private postEvery = Math.round(scope.sampleRate * POST_EVERY_S);
  private kept = new Float32Array(Math.round(scope.sampleRate * KEEP_S));
  private keptPos = 0;
  private keptFull = false;
  private rec: Float32Array[] | null = null;
  private recLen = 0;

  constructor() {
    super();
    this.dec = new CwDecoder(scope.sampleRate, {
      onText: (s, c) => {
        this.text += s;
        for (let i = 0; i < s.length; i++) this.conf.push(c);
      },
      onPending: (w, c) => {
        this.pending = w;
        this.pendingConf = c;
      },
      onFrame: (e, t, k) => {
        this.env.push(e);
        this.thr.push(t);
        this.key.push(k ? 1 : 0);
      },
    });
    this.port.onmessage = (ev: MessageEvent<ToWorklet>) => {
      const m = ev.data;
      if (m.type === 'tone') this.dec.setTone(m.hz);
      // the last 60 s survives a reset so it can still be saved after a stop
      else if (m.type === 'reset') {
        this.dec.reset();
        this.skim.reset();
        this.pending = '';
        this.pendingConf = [];
      } else if (m.type === 'filter') {
        this.dec.setWordFilter(m.on);
        this.skim.setWordFilter(m.on);
      }
      else if (m.type === 'dump') this.dump(m.id);
      else if (m.type === 'record') {
        this.rec = [];
        this.recParts = [];
        this.recLen = 0;
      } else if (m.type === 'stopRecord') this.stopRecord(m.id);
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0];
    if (ch) {
      this.dec.process(ch);
      this.skim.process(ch, this.dec);
      this.keep(ch);
      if (this.rec) {
        this.rec.push(ch.slice());
        this.recLen += ch.length;
        // past the limit just stop adding, the page still gets it all on stop
        if (this.recLen >= scope.sampleRate * RECORD_MAX_S) {
          this.recParts = this.rec;
          this.rec = null;
        }
      }
      this.samples += ch.length;
    }
    if (this.samples >= this.postEvery) {
      this.samples = 0;
      this.flush();
    }
    return true;
  }

  private keep(x: Float32Array) {
    for (let i = 0; i < x.length; i++) {
      this.kept[this.keptPos++] = x[i];
      if (this.keptPos === this.kept.length) {
        this.keptPos = 0;
        this.keptFull = true;
      }
    }
  }

  private recParts: Float32Array[] = [];

  private stopRecord(id: number) {
    const parts = this.rec ?? this.recParts;
    this.rec = null;
    this.recParts = [];
    const samples = new Float32Array(this.recLen);
    let pos = 0;
    for (const p of parts) {
      samples.set(p, pos);
      pos += p.length;
    }
    this.recLen = 0;
    const msg: Dump = { type: 'dump', id, samples, sampleRate: scope.sampleRate };
    this.port.postMessage(msg, [samples.buffer]);
  }

  private dump(id: number) {
    let samples: Float32Array;
    if (!this.keptFull) samples = this.kept.slice(0, this.keptPos);
    else {
      samples = new Float32Array(this.kept.length);
      samples.set(this.kept.subarray(this.keptPos));
      samples.set(this.kept.subarray(0, this.keptPos), this.kept.length - this.keptPos);
    }
    const msg: Dump = { type: 'dump', id, samples, sampleRate: scope.sampleRate };
    this.port.postMessage(msg, [samples.buffer]);
  }

  private flush() {
    const env = Float32Array.from(this.env);
    const thr = Float32Array.from(this.thr);
    const key = Uint8Array.from(this.key);
    const msg: Update = {
      type: 'update',
      text: this.text,
      conf: this.conf,
      pending: this.pending,
      pendingConf: this.pendingConf,
      lanes: this.skim.take(),
      env,
      thr,
      key,
      ...this.dec.stats,
    };
    this.port.postMessage(msg, [env.buffer, thr.buffer, key.buffer]);
    this.text = '';
    this.conf = [];
    this.env = [];
    this.thr = [];
    this.key = [];
  }
}

scope.registerProcessor('cw-decoder', CwProcessor);
