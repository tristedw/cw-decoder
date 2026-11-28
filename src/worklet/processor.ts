import { CwDecoder } from '../decode/decoder';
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
  private text = '';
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
      onText: (s) => {
        this.text += s;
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
      else if (m.type === 'reset') {
        this.dec.reset();
        this.keptPos = 0;
        this.keptFull = false;
      } else if (m.type === 'dump') this.dump();
      else if (m.type === 'record') {
        this.rec = [];
        this.recLen = 0;
      } else if (m.type === 'stopRecord') this.stopRecord();
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0];
    if (ch) {
      this.dec.process(ch);
      this.keep(ch);
      if (this.rec) {
        this.rec.push(ch.slice());
        this.recLen += ch.length;
        if (this.recLen >= scope.sampleRate * RECORD_MAX_S) this.stopRecord();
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

  private stopRecord() {
    const parts = this.rec ?? [];
    this.rec = null;
    const samples = new Float32Array(this.recLen);
    let pos = 0;
    for (const p of parts) {
      samples.set(p, pos);
      pos += p.length;
    }
    this.recLen = 0;
    const msg: Dump = { type: 'dump', samples, sampleRate: scope.sampleRate };
    this.port.postMessage(msg, [samples.buffer]);
  }

  private dump() {
    let samples: Float32Array;
    if (!this.keptFull) samples = this.kept.slice(0, this.keptPos);
    else {
      samples = new Float32Array(this.kept.length);
      samples.set(this.kept.subarray(this.keptPos));
      samples.set(this.kept.subarray(0, this.keptPos), this.kept.length - this.keptPos);
    }
    const msg: Dump = { type: 'dump', samples, sampleRate: scope.sampleRate };
    this.port.postMessage(msg, [samples.buffer]);
  }

  private flush() {
    const env = Float32Array.from(this.env);
    const thr = Float32Array.from(this.thr);
    const key = Uint8Array.from(this.key);
    const msg: Update = { type: 'update', text: this.text, env, thr, key, ...this.dec.stats };
    this.port.postMessage(msg, [env.buffer, thr.buffer, key.buffer]);
    this.text = '';
    this.env = [];
    this.thr = [];
    this.key = [];
  }
}

scope.registerProcessor('cw-decoder', CwProcessor);
