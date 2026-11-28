const N = 1200; // 2.4 s of 2 ms frames

// Envelope scope. Shows the detector output, where the threshold sits, and
// the key state shaded behind it. Mostly for checking levels.
export class Scope {
  private env = new Float32Array(N);
  private thr = new Float32Array(N);
  private key = new Uint8Array(N);
  private head = 0;
  private scale = 0;
  private g: CanvasRenderingContext2D;

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!;
  }

  clear() {
    this.env.fill(0);
    this.thr.fill(0);
    this.key.fill(0);
    this.scale = 0;
  }

  push(env: Float32Array, thr: Float32Array, key: Uint8Array) {
    for (let i = 0; i < env.length; i++) {
      this.env[this.head] = env[i];
      this.thr[this.head] = thr[i];
      this.key[this.head] = key[i];
      this.head = (this.head + 1) % N;
    }
  }

  draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const g = this.g;
    g.clearRect(0, 0, w, h);

    let max = 0;
    for (let i = 0; i < N; i++) max = Math.max(max, this.env[i]);
    const target = max * 1.15;
    this.scale = target > this.scale ? target : this.scale + (target - this.scale) * 0.03;
    if (this.scale <= 0) return;

    const pad = 4 * dpr;
    const x = (i: number) => (i / (N - 1)) * w;
    const y = (v: number) => h - pad - (v / this.scale) * (h - pad * 2);

    g.fillStyle = 'rgba(244, 182, 63, 0.13)';
    let start = -1;
    for (let i = 0; i <= N; i++) {
      const on = i < N && this.key[(this.head + i) % N] === 1;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        g.fillRect(x(start), 0, x(i) - x(start), h);
        start = -1;
      }
    }

    g.lineWidth = 1 * dpr;
    g.strokeStyle = '#f4b63f';
    g.setLineDash([4 * dpr, 4 * dpr]);
    g.beginPath();
    for (let i = 0; i < N; i++) {
      const v = this.thr[(this.head + i) % N];
      if (i === 0) g.moveTo(x(i), y(v));
      else g.lineTo(x(i), y(v));
    }
    g.stroke();

    g.setLineDash([]);
    g.lineWidth = 1.5 * dpr;
    g.strokeStyle = '#6fd3df';
    g.beginPath();
    for (let i = 0; i < N; i++) {
      const v = this.env[(this.head + i) % N];
      if (i === 0) g.moveTo(x(i), y(v));
      else g.lineTo(x(i), y(v));
    }
    g.stroke();
  }
}
