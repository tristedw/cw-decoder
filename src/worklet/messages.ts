import type { DecoderStats } from '../decode/decoder';

export type ToWorklet =
  | { type: 'tone'; hz: number | null }
  | { type: 'reset' }
  | { type: 'dump' }
  | { type: 'record' }
  | { type: 'stopRecord' };

export type Update = DecoderStats & {
  type: 'update';
  text: string;
  env: Float32Array;
  thr: Float32Array;
  key: Uint8Array;
};

export type Dump = { type: 'dump'; samples: Float32Array; sampleRate: number };

export type FromWorklet = Update | Dump;
