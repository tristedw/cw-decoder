import { readFileSync } from "node:fs";
import { CwDecoder } from "../src/decode/decoder";
import { Skimmer } from "../src/decode/skimmer";
import { rng } from "../src/synth/cw";

// False alarm check. Feeds the decoder audio with no CW in it at all, room
// noise, talking, clicks, hum, music, and counts every character that comes
// out of the main decoder and the skimmer lanes. The goal is zero.

const SR = 48000;
const SECONDS = 20;

type Gen = (r: ReturnType<typeof rng>) => Float32Array;

// one voice, pitch wandering around like speech, harmonics shaped by three
// formants, chopped into syllables a few times a second
function talker(
  r: ReturnType<typeof rng>,
  x: Float32Array,
  base: number,
  level: number,
) {
  let ph = 0;
  let f0 = base;
  let target = base;
  let env = 0;
  let on = false;
  let nextSyl = 0;
  let f1 = 500;
  let f2 = 1500;
  for (let i = 0; i < x.length; i++) {
    if (i >= nextSyl) {
      on = r.next() < 0.75;
      nextSyl = i + SR * (0.08 + r.next() * 0.25);
      target = base * (0.8 + r.next() * 0.5);
      f1 = 300 + r.next() * 600;
      f2 = 900 + r.next() * 1600;
    }
    f0 += (target - f0) * 0.0005;
    env += ((on ? 1 : 0) - env) * 0.002;
    ph +=
      (2 * Math.PI * f0 * (1 + 0.01 * Math.sin((2 * Math.PI * 5 * i) / SR))) /
      SR;
    let v = 0;
    for (let k = 1; k * f0 < 4000; k++) {
      const f = k * f0;
      const w =
        Math.exp(-(((f - f1) / 200) ** 2)) +
        0.6 * Math.exp(-(((f - f2) / 300) ** 2)) +
        0.3 / k;
      v += w * Math.sin(k * ph);
    }
    x[i] += v * env * level;
  }
}

function noise(r: ReturnType<typeof rng>, x: Float32Array, level: number) {
  for (let i = 0; i < x.length; i++) x[i] += r.gauss() * level;
}

function pink(r: ReturnType<typeof rng>, x: Float32Array, level: number) {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < x.length; i++) {
    const w = r.gauss();
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    x[i] += (b0 + b1 + b2 + w * 0.1848) * level * 0.2;
  }
}

export const GENS: Record<string, Gen> = {
  white: (r) => {
    const x = new Float32Array(SR * SECONDS);
    noise(r, x, 0.02);
    return x;
  },
  pink: (r) => {
    const x = new Float32Array(SR * SECONDS);
    pink(r, x, 0.05);
    return x;
  },
  talking: (r) => {
    const x = new Float32Array(SR * SECONDS);
    pink(r, x, 0.01);
    talker(r, x, 120, 0.02);
    return x;
  },
  "talking high": (r) => {
    const x = new Float32Array(SR * SECONDS);
    pink(r, x, 0.01);
    talker(r, x, 220, 0.02);
    return x;
  },
  "two talking": (r) => {
    const x = new Float32Array(SR * SECONDS);
    pink(r, x, 0.01);
    talker(r, x, 110, 0.015);
    talker(r, x, 200, 0.015);
    return x;
  },
  "talk over band": (r) => {
    // radio hiss on, someone talking over it
    const x = new Float32Array(SR * SECONDS);
    noise(r, x, 0.01);
    talker(r, x, 140, 0.03);
    return x;
  },
  clicks: (r) => {
    // typing, things being set down
    const x = new Float32Array(SR * SECONDS);
    pink(r, x, 0.01);
    for (
      let t = 0;
      t < x.length;
      t += Math.floor(SR * (0.05 + r.next() * 0.4))
    ) {
      const a = 0.1 + r.next() * 0.4;
      for (let k = 0; k < 400 && t + k < x.length; k++)
        x[t + k] += a * r.gauss() * Math.exp(-k / 60);
    }
    return x;
  },
  hum: (r) => {
    // fan or fridge, steady tones that wobble
    const x = new Float32Array(SR * SECONDS);
    pink(r, x, 0.02);
    for (let i = 0; i < x.length; i++) {
      const wob = 1 + 0.5 * Math.sin((2 * Math.PI * 0.7 * i) / SR);
      for (const f of [360, 480, 600])
        x[i] += 0.004 * wob * Math.sin((2 * Math.PI * f * i) / SR);
    }
    return x;
  },
  music: (r) => {
    // notes a few hundred ms long, the closest thing to keyed tones
    const x = new Float32Array(SR * SECONDS);
    pink(r, x, 0.01);
    let t = 0;
    while (t < x.length) {
      const len = Math.floor(SR * (0.15 + r.next() * 0.5));
      const f = 220 * 2 ** (Math.floor(r.next() * 24) / 12);
      for (let k = 0; k < len && t + k < x.length; k++) {
        const e = Math.min(1, k / 400) * Math.exp(-k / (len * 0.8));
        for (let h = 1; h <= 4; h++)
          x[t + k] += (0.02 / h) * e * Math.sin((2 * Math.PI * f * h * k) / SR);
      }
      t += len;
    }
    return x;
  },
  agc: (r) => {
    // receiver noise pumping up and down with the AGC
    const x = new Float32Array(SR * SECONDS);
    let lvl = 0.01;
    let next = 0;
    for (let i = 0; i < x.length; i++) {
      if (i >= next) {
        lvl = 0.003 + r.next() * 0.03;
        next = i + SR * (0.1 + r.next() * 1.2);
      }
      x[i] = r.gauss() * lvl;
    }
    return x;
  },
};

function readWav(path: string, from: number, to: number) {
  const b = readFileSync(path);
  const sr = b.readUInt32LE(24);
  let pos = 12;
  while (b.toString("ascii", pos, pos + 4) !== "data")
    pos += 8 + b.readUInt32LE(pos + 4);
  const n = b.readUInt32LE(pos + 4) / 2;
  const a = Math.floor(from * sr);
  const z = Math.min(n, Math.floor(to * sr));
  const x = new Float32Array(z - a);
  for (let i = a; i < z; i++) x[i - a] = b.readInt16LE(pos + 8 + i * 2) / 32768;
  return x;
}

// stretches of the real recordings with no CW in them, just talking or noise
const REAL: [string, string, number, number][] = [
  ["rx noise", "samples/cw-20261128-170731.wav", 13.8, 20.5],
  ["talking", "samples/cw-20261128-164916.wav", 3.0, 10.0],
  ["knocks", "samples/cw-20261128-170731.wav", 59.5, 64],
];

function run(x: Float32Array) {
  let main = "";
  let lanes = "";
  const d = new CwDecoder(SR, { onText: (s) => (main += s) });
  const sk = new Skimmer(SR);
  for (let i = 0; i < x.length; i += 128) {
    const b = x.subarray(i, i + 128);
    d.process(b);
    sk.process(b, d);
    for (const u of sk.take()) if (u.text) lanes += u.text;
  }
  return { main: main.trim(), lanes: lanes.trim() };
}

export function quietRun(x: Float32Array) {
  return run(x);
}

if (process.argv[1]?.endsWith("quiet.ts")) main();

function main() {
  let total = 0;
  const count = (s: string) => s.replace(/\s/g, "").length;
  for (const [name, gen] of Object.entries(GENS)) {
    for (const seed of [3, 17]) {
      const { main, lanes } = run(gen(rng(seed)));
      total += count(main) + count(lanes);
      console.log(
        `${name.padEnd(15)} seed ${String(seed).padEnd(3)} main ${JSON.stringify(main)} lanes ${JSON.stringify(lanes)}`,
      );
    }
  }
  for (const [name, path, a, b] of REAL) {
    try {
      const { main, lanes } = run(readWav(path, a, b));
      total += count(main) + count(lanes);
      console.log(
        `${name.padEnd(15)} real     main ${JSON.stringify(main)} lanes ${JSON.stringify(lanes)}`,
      );
    } catch {
      console.log(`${name.padEnd(15)} missing ${path}`);
    }
  }
  console.log(`false characters ${total}`);
}
