type Stop = [number, [number, number, number]];

const STOPS: Stop[] = [
  [0.0, [13, 22, 32]],
  [0.35, [29, 78, 107]],
  [0.6, [63, 176, 184]],
  [0.82, [244, 182, 63]],
  [1.0, [255, 246, 220]],
];

function buildLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < STOPS.length - 2 && t > STOPS[k + 1][0]) k++;
    const [t0, c0] = STOPS[k];
    const [t1, c1] = STOPS[k + 1];
    const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = c0[c] + (c1[c] - c0[c]) * f;
  }
  return lut;
}

const SPAN_DB = 45;

export class Waterfall {
  // running noise floor in dB, other code reads this to judge signal strength
  floor = -90;

  private g: CanvasRenderingContext2D;
  private row: ImageData | null = null;
  private lut = buildLut();
  private primed = false;
  private rows = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private fMin: number,
    private fMax: number,
  ) {
    this.g = canvas.getContext('2d', { willReadFrequently: false })!;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (w === this.canvas.width && h === this.canvas.height) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.row = this.g.createImageData(w, 1);
    this.clear();
  }

  clear() {
    this.g.fillStyle = 'rgb(13, 22, 32)';
    this.g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.primed = false;
    this.rows = 0;
  }

  // db is the analyser spectrum, binHz is the width of one bin
  push(db: Float32Array, binHz: number) {
    if (!this.row) return;
    const w = this.canvas.width;
    const px = this.row.data;
    const lo = Math.floor(this.fMin / binHz);
    const hi = Math.min(db.length - 1, Math.ceil(this.fMax / binHz));

    let sum = 0;
    for (let i = lo; i <= hi; i++) sum += Math.max(-140, db[i]);
    const mean = sum / (hi - lo + 1);
    // skip digital silence so the floor does not start out pinned at the
    // bottom, and adapt fast for the first second or so
    if (mean > -135) {
      if (!this.primed) {
        this.floor = mean;
        this.primed = true;
      } else {
        this.floor += (mean - this.floor) * (this.rows < 60 ? 0.2 : 0.02);
      }
      this.rows++;
    }

    const base = this.floor + 3;
    for (let x = 0; x < w; x++) {
      const pos = (this.fMin + (x / w) * (this.fMax - this.fMin)) / binHz;
      const i = Math.floor(pos);
      const frac = pos - i;
      const a = Math.max(-140, db[i]);
      const b = Math.max(-140, db[Math.min(db.length - 1, i + 1)]);
      const v = (a + (b - a) * frac - base) / SPAN_DB;
      const idx = Math.round(Math.min(1, Math.max(0, v)) * 255) * 3;
      const o = x * 4;
      px[o] = this.lut[idx];
      px[o + 1] = this.lut[idx + 1];
      px[o + 2] = this.lut[idx + 2];
      px[o + 3] = 255;
    }

    this.g.drawImage(this.canvas, 0, 1);
    this.g.putImageData(this.row, 0, 0);
  }
}
