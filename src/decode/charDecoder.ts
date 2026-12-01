import { encode, lookup, UNKNOWN } from './morse';
import { isCallsign } from './callsign';

export type Element = { ms: number; q: number };
export type Guess = { text: string; conf: number; fixed: boolean };

// how far from the threshold, as a ratio, counts as fully certain
const SURE_RATIO = Math.log(1.5);
// most a fix can cost before giving up and printing *
const MAX_FIX_COST = 1.2;

function valid(p: string) {
  return p.length > 0 && lookup(p) !== UNKNOWN;
}

// 0 right on the threshold, 1 well clear of it
function certainty(ms: number, threshold: number) {
  return Math.min(1, Math.abs(Math.log(ms / threshold)) / SURE_RATIO);
}

type Option = { parts: string[]; cost: number };

// Turns one character's marks into text with a confidence.
//
// Confidence is the mark strength next to the station times how clearly each
// mark falls on its side of the dit/dah line. If the pattern is not real
// morse it tries the cheapest fixes: flipping the least certain marks, or
// splitting at an inside gap that was close to a letter gap. That is how a V
// with one smeared dah gets read as V instead of *.
export function decodeChar(els: Element[], gaps: number[], dit: number, dah: number, unit: number): Guess {
  const mid = (dit + dah) / 2;
  const amp = els.reduce((s, e) => s + e.q, 0) / Math.max(1, els.length);
  const sym = els.map((e) => (e.ms < mid ? '.' : '-'));
  const cert = els.map((e) => certainty(e.ms, mid));
  const pattern = sym.join('');

  if (valid(pattern)) {
    const timing = Math.min(...cert);
    return { text: lookup(pattern), conf: amp * (0.55 + 0.45 * timing), fixed: false };
  }

  const flip = (s: string[], i: number) => s.map((c, k) => (k === i ? (c === '.' ? '-' : '.') : c));
  const options: Option[] = [];
  const consider = (s: string[], cost: number) => {
    const p = s.join('');
    if (valid(p)) options.push({ parts: [p], cost });
    // try a split at each inside gap too
    for (let j = 0; j < gaps.length && j < s.length - 1; j++) {
      const a = s.slice(0, j + 1).join('');
      const b = s.slice(j + 1).join('');
      if (!valid(a) || !valid(b)) continue;
      const splitCost = certainty(gaps[j], 2 * unit);
      options.push({ parts: [a, b], cost: cost + splitCost });
    }
  };

  consider(sym, 0);
  for (let i = 0; i < sym.length; i++) {
    consider(flip(sym, i), cert[i]);
    if (sym.length > 7) continue;
    for (let j = i + 1; j < sym.length; j++) consider(flip(flip(sym, i), j), cert[i] + cert[j]);
  }

  options.sort((a, b) => a.cost - b.cost);
  const best = options[0];
  if (!best || best.cost > MAX_FIX_COST) return { text: UNKNOWN, conf: amp * 0.3, fixed: false };
  const text = best.parts.map(lookup).join('');
  return { text, conf: amp * 0.5 * Math.max(0.3, 1 - best.cost / 1.5), fixed: true };
}

// letters noise tends to make on its own
const NOISE_LETTERS = new Set(['E', 'I', 'T', 'S', 'H', 'N', 'A', 'M']);

// short words that come up all the time in QSOs and contests. anything this
// short that is not on the list is more likely noise than a real word
const KNOWN = new Set([
  'TU', 'CQ', 'DE', 'UR', 'OM', 'ES', 'GM', 'GA', 'GE', 'FB', 'HI', 'DX', 'OK', 'NR', 'RR', 'ID', 'HW',
  'AA', 'NA', 'SS', 'BK', 'WX', 'HR', 'GL', 'QRZ', 'TNX', 'TKS', 'RST', 'QTH', 'AGN', 'PSE',
  'QSL', 'QSO', 'QRP', 'ANT', 'PWR', 'SRI', 'CUL', 'NAME', 'TEST', 'THE', '5NN', '599', '73', '88', '72',
]);

// lone characters that mean something on their own
const SINGLE = new Set(['K', 'R', '?']);

// Decides if a finished word is worth keeping. Noise, pileups and weak
// callers mostly come out as lone letters, short words made of the letters
// noise likes to make, or words with a * in them.
// a word that is clearly meant, a common one, a callsign or a number
export function likelyWord(w: string): boolean {
  return KNOWN.has(w) || isCallsign(w) || /^[0-9]{1,4}$/.test(w);
}

export function keepWord(chars: string[], conf: number[]): boolean {
  const n = chars.length;
  if (!n) return false;
  const w = chars.join('');
  const mean = conf.reduce((a, b) => a + b, 0) / n;
  if (mean < 0.45) return false;
  if (KNOWN.has(w) || /^<[A-Z]{2}>$/.test(w)) return true;
  // zones and serials, a lone 7 after 5NN is real
  if (/^[0-9]+$/.test(w)) return mean >= 0.6;
  if (n === 1) return SINGLE.has(w) && mean >= 0.6;
  if (w.includes(UNKNOWN) && n <= 4) return false;
  // the same noise letter over and over, TTTT or EEEEE, is a carrier
  // flapping or static, never a word
  if (/^([ETIMS])\1+$/.test(w)) return false;
  if (isCallsign(w)) return true;
  const noisy = chars.filter((c) => NOISE_LETTERS.has(c)).length / n;
  if (n === 2) return noisy < 1 && mean >= 0.85;
  if (noisy === 1 && n <= 5) return false;
  const mush = chars.filter((c) => c === 'E' || c === 'I' || c === UNKNOWN).length / n;
  if (mush >= 0.5 && mean < 0.85) return false;
  return true;
}

export { encode };
