import type { DecoderStats } from '../decode/decoder';

export type ToWorklet =
  | { type: 'tone'; hz: number | null }
  | { type: 'reset' }
  | { type: 'dump'; id: number }
  | { type: 'record' }
  | { type: 'stopRecord'; id: number };

export type Update = DecoderStats & {
  type: 'update';
  text: string;
  // confidence for each character in text, 0 to 1
  conf: number[];
  env: Float32Array;
  thr: Float32Array;
  key: Uint8Array;
};

export type Dump = { type: 'dump'; id: number; samples: Float32Array; sampleRate: number };

export type FromWorklet = Update | Dump;
