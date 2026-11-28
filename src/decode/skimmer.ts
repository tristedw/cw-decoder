import { CwDecoder } from './decoder';

// most extra stations decoded at once, past this the CPU cost adds up
const MAX_LANES = 6;
// a new lane needs this much room from the main tone and other lanes, closer
// than that it just picks up the bigger station's keying
const SPACING_HZ = 80;
// a lane with no keying seen for this long gets dropped
const DROP_AFTER_S = 20;
const SCAN_EVERY_S = 0.25;
// audio a new lane gets run through first, so it catches the start
const PREROLL_S = 1.5;

export type LaneUpdate = {
  id: number;
  tone: number;
  wpm: number;
  learning: boolean;
  // text since the last update
  text: string;
  conf: number[];
};

class Lane {
  text = '';
  conf: number[] = [];
  lastSeen: number;
  dec: CwDecoder;

  constructor(
    readonly id: number,
    readonly tone: number,
    sampleRate: number,
    now: number,
  ) {
    this.lastSeen = now;
    this.dec = new CwDecoder(sampleRate, {
      onText: (s, c) => {
        this.text += s;
        for (let i = 0; i < s.length; i++) this.conf.push(c);
      },
    });
    this.dec.setTone(tone);
  }
}

// Decodes every other keyed signal on the band next to the main decoder.
// Uses the main decoder's list of keyed peaks and starts a fixed tone decoder
// on each one that is far enough from the main tone and the other lanes.
export class Skimmer {
  private lanes: Lane[] = [];
  private nextId = 1;
  private now = 0;
  private lastScan = 0;
  private ring: Float32Array;
  private ringPos = 0;
  private ringFull = false;
  private filter = true;

  constructor(private sampleRate: number) {
    this.ring = new Float32Array(Math.round(sampleRate * PREROLL_S));
  }

  process(x: Float32Array, main: CwDecoder) {
    for (let i = 0; i < x.length; i++) {
      this.ring[this.ringPos++] = x[i];
      if (this.ringPos === this.ring.length) {
        this.ringPos = 0;
        this.ringFull = true;
      }
    }
    for (const l of this.lanes) l.dec.process(x);
    this.now += x.length / this.sampleRate;
    if (this.now - this.lastScan >= SCAN_EVERY_S) {
      this.lastScan = this.now;
      this.scan(main);
    }
  }

  setWordFilter(on: boolean) {
    this.filter = on;
    for (const l of this.lanes) l.dec.setWordFilter(on);
  }

  reset() {
    this.lanes = [];
    this.ringPos = 0;
    this.ringFull = false;
  }

  // every lane, with whatever text came out since the last call
  take(): LaneUpdate[] {
    return this.lanes.map((l) => {
      const st = l.dec.stats;
      const u: LaneUpdate = {
        id: l.id,
        tone: l.tone,
        wpm: st.wpm,
        learning: st.acquiring,
        text: l.text,
        conf: l.conf,
      };
      l.text = '';
      l.conf = [];
      return u;
    });
  }

  private scan(main: CwDecoder) {
    const mainTone = main.stats.tone;
    const near = (a: number, b: number) => Math.abs(a - b) < SPACING_HZ;

    // the main decoder moved onto a lane, it covers that station now
    if (mainTone !== null) this.lanes = this.lanes.filter((l) => !near(l.tone, mainTone));

    for (const p of main.peaks) {
      if (mainTone !== null && near(p.hz, mainTone)) continue;
      const lane = this.lanes.find((l) => near(l.tone, p.hz));
      if (lane) {
        lane.lastSeen = this.now;
        continue;
      }
      if (this.lanes.length >= MAX_LANES) continue;
      const l = new Lane(this.nextId++, p.hz, this.sampleRate, this.now);
      l.dec.setWordFilter(this.filter);
      l.dec.process(this.preroll());
      this.lanes.push(l);
    }

    this.lanes = this.lanes.filter((l) => this.now - l.lastSeen < DROP_AFTER_S);
  }

  private preroll(): Float32Array {
    if (!this.ringFull) return this.ring.slice(0, this.ringPos);
    const out = new Float32Array(this.ring.length);
    out.set(this.ring.subarray(this.ringPos));
    out.set(this.ring.subarray(0, this.ringPos), this.ring.length - this.ringPos);
    return out;
  }
}
