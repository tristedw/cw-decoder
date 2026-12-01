import { encode, lookup, UNKNOWN } from './morse';
import { isCallsign } from './callsign';

export type Element = { ms: number; q: number };
export type Guess = { text: string; conf: number; fixed: boolean };

// how far from the threshold, as a ratio, counts as fully certain
const SURE_RATIO = Math.log(1.5);
// most a fix can cost before giving up and printing *
// rarity adds a little to every reading, so this has room for it
const MAX_FIX_COST = 1.5;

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
  // halfway between the middle by length and the middle by ratio. noise
  // moves marks by a fixed amount, a sloppy fist by a share of their length
  const mid = Math.sqrt(((dit + dah) / 2) * Math.sqrt(dit * dah));
  const amp = els.reduce((s, e) => s + e.q, 0) / Math.max(1, els.length);
  const sym = els.map((e) => (e.ms < mid ? '.' : '-'));
  const cert = els.map((e) => certainty(e.ms, mid));
  const pattern = sym.join('');

  // A clean, sure read of a common letter is taken as is. Anything shakier
  // goes up against the other readings noise could have made out of the
  // same marks, and the one with the lowest cost wins. Each reading costs
  // how unsure the marks it overrules were, plus a little for how rare the
  // letter is, so a borderline mark tips toward E or N rather than a
  // prosign nobody sends.
  const timing = cert.length ? Math.min(...cert) : 0;
  const tooLong = els.some((e) => e.ms > LONG_MARK_DAHS * dah);
  if (valid(pattern) && timing >= SURE_ENOUGH && !tooLong) {
    return { text: lookup(pattern), conf: amp * (0.55 + 0.45 * timing), fixed: false };
  }

  const flip = (s: string[], i: number) => s.map((c, k) => (k === i ? (c === '.' ? '-' : '.') : c));
  const options: Option[] = [];
  const consider = (s: string[], g: number[], cost: number) => {
    const p = s.join('');
    if (valid(p)) options.push({ parts: [p], cost: cost + rarity(p) });
    // try a split at each inside gap too
    for (let j = 0; j < g.length && j < s.length - 1; j++) {
      const a = s.slice(0, j + 1).join('');
      const b = s.slice(j + 1).join('');
      if (!valid(a) || !valid(b)) continue;
      const splitCost = certainty(g[j], 2 * unit);
      options.push({ parts: [a, b], cost: cost + splitCost + rarity(a) + rarity(b) });
    }
  };

  consider(sym, gaps, 0);
  for (let i = 0; i < sym.length; i++) {
    consider(flip(sym, i), gaps, cert[i]);
    if (sym.length > 7) continue;
    for (let j = i + 1; j < sym.length; j++) consider(flip(flip(sym, i), j), gaps, cert[i] + cert[j]);
  }
  // a mark broken in two by a fade or a noise dip: two marks with a very
  // short gap between them read as one
  for (let j = 0; j < gaps.length && j < els.length - 1; j++) {
    if (gaps[j] > MERGE_GAP_DITS * dit) continue;
    const ms = els[j].ms + gaps[j] + els[j + 1].ms;
    const s = [...sym.slice(0, j), ms < mid ? '.' : '-', ...sym.slice(j + 2)];
    const g = [...gaps.slice(0, j), ...gaps.slice(j + 1)];
    consider(s, g, MERGE_COST * (gaps[j] / (MERGE_GAP_DITS * dit)));
  }
  // dahs run together when noise fills the gap between them, a mark two or
  // three dahs long is most likely that many dahs
  for (let i = 0; i < els.length; i++) {
    const n = Math.round((els[i].ms + dit) / (dah + dit));
    if (n < 2 || n > 4) continue;
    const s = [...sym.slice(0, i), ...Array(n).fill('-'), ...sym.slice(i + 1)];
    const g = [...gaps.slice(0, i), ...Array(n - 1).fill(dit), ...gaps.slice(i)];
    consider(s, g, LONG_SPLIT_COST);
  }
  // a weak blip that was only noise, dropped
  for (let i = 0; i < els.length && els.length > 1; i++) {
    if (els[i].q >= DROP_MAX_Q) continue;
    const s = [...sym.slice(0, i), ...sym.slice(i + 1)];
    const g = i === 0 ? gaps.slice(1) : [...gaps.slice(0, i - 1), ...gaps.slice(i)];
    consider(s, g, DROP_COST * (els[i].q / DROP_MAX_Q) + DROP_BASE);
  }

  options.sort((a, b) => a.cost - b.cost);
  const best = options[0];
  if (!best || best.cost > MAX_FIX_COST) return { text: UNKNOWN, conf: amp * 0.3, fixed: false };
  const text = best.parts.map(lookup).join('');
  // the reading the marks gave straight up won, it just was not that sure
  if (best.parts.length === 1 && best.parts[0] === pattern) {
    return { text, conf: amp * (0.55 + 0.45 * timing), fixed: false };
  }
  return { text, conf: amp * 0.5 * Math.max(0.3, 1 - best.cost / 1.5), fixed: true };
}

// how often each character turns up in CW traffic, contests and ragchews,
// roughly. the cost is the log of how much rarer than E it is, kept small
// so it only breaks ties between readings the timing cannot tell apart
const FREQ: Record<string, number> = {
  E: 12, T: 9, A: 8, O: 7.5, N: 7.5, I: 7, S: 6.5, R: 6, H: 4.5, L: 4, D: 4, C: 3.5, U: 3, M: 3, W: 3.5,
  // callsigns lean hard on a few letters, VE, K, W, JA, so those get a lift
  F: 2.2, G: 2, Y: 2, P: 2, B: 1.6, V: 3, K: 4, X: 1, J: 1.5, Q: 1.2, Z: 0.5,
  '0': 1.5, '1': 1.5, '2': 1.3, '3': 1.3, '4': 1.2, '5': 2, '6': 1, '7': 1.2, '8': 1, '9': 1.2,
  '?': 0.4, '/': 0.4, '=': 0.2, '.': 0.15, ',': 0.15,
};
const RARITY_WEIGHT = 0.15;
const RARE_FLOOR = 0.05;

function rarity(p: string) {
  const f = FREQ[lookup(p)] ?? RARE_FLOOR;
  return RARITY_WEIGHT * Math.log(12 / f);
}

// a read with every mark at least this sure skips the search
const SURE_ENOUGH = 0.8;
// two marks this close, in dits, may be one mark split by a dip
const MERGE_GAP_DITS = 0.5;
const MERGE_COST = 0.6;
// marks weaker than this may be noise, and what dropping one costs
const DROP_MAX_Q = 0.5;
const DROP_COST = 0.8;
const DROP_BASE = 0.2;
const LONG_SPLIT_COST = 0.35;
// a mark this many dahs long is suspect
const LONG_MARK_DAHS = 1.6;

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

// everyday short words, made of exactly the letters noise likes to make, so
// they only count when the letters came through clean
const COMMON_SHORT = new Set([
  'AN', 'AS', 'AT', 'AM', 'BE', 'BY', 'DO', 'GO', 'HE', 'IF', 'IN', 'IS', 'IT', 'ME', 'MY', 'NO',
  'OF', 'ON', 'OR', 'SO', 'TO', 'UP', 'US', 'WE', 'AND', 'ARE', 'BUT', 'CAN', 'FOR', 'HAS', 'HIS', 'ITS',
  'NOT', 'ONE', 'OUT', 'SEE', 'SHE', 'THAT', 'THIS', 'WAS', 'WITH', 'YOU', 'ALL', 'ANY', 'HAD', 'HER', 'NEW',
  'NOW', 'OUR', 'TWO', 'USE', 'WAY', 'WHO', 'GET', 'HIM', 'HOW', 'MAN', 'MAY', 'SAY', 'SET', 'TIME', 'ALSO',
]);
const COMMON_MIN_CONF = 0.75;

// Decides if a finished word is worth keeping. Noise, pileups and weak
// callers mostly come out as lone letters, short words made of the letters
// noise likes to make, or words with a * in them.
// a word that is clearly meant, a common one, a callsign or a number
export function likelyWord(w: string): boolean {
  return KNOWN.has(w) || isCallsign(w) || /^[0-9]{1,4}$/.test(w);
}

// Two words sent with a short gap between them run together, CQTEST or
// TUWH7T. When the whole thing means nothing but it cuts cleanly into a
// known word and a callsign or another known word, that is where it splits.
// returns where to cut, or 0 to leave it alone
export function splitPoint(w: string): number {
  if (w.length < 4 || likelyWord(w)) return 0;
  for (let i = 2; i <= w.length - 2; i++) {
    const a = w.slice(0, i);
    const b = w.slice(i);
    if (KNOWN.has(a) && (KNOWN.has(b) || isCallsign(b))) return i;
    if (isCallsign(a) && KNOWN.has(b)) return i;
  }
  return 0;
}

export function keepWord(chars: string[], conf: number[]): boolean {
  const n = chars.length;
  if (!n) return false;
  const w = chars.join('');
  const mean = conf.reduce((a, b) => a + b, 0) / n;
  if (mean < 0.45) return false;
  if (KNOWN.has(w) || /^<[A-Z]{2}>$/.test(w)) return true;
  if (COMMON_SHORT.has(w) && mean >= COMMON_MIN_CONF) return true;
  // zones and serials, a lone 7 after 5NN is real
  if (/^[0-9]+$/.test(w)) return mean >= 0.6;
  if (n === 1) return SINGLE.has(w) && mean >= 0.6;
  if (w.includes(UNKNOWN) && n <= 4) return false;
  // the same noise letter over and over, TTTT or EEEEE, is a carrier
  // flapping or static, never a word
  if (/^([ETIMS])\1+$/.test(w)) return false;
  // single mark letters strung together, ETETT, is flicker on noise
  if (/^[ET]+$/.test(w)) return false;
  if (isCallsign(w)) return true;
  const noisy = chars.filter((c) => NOISE_LETTERS.has(c)).length / n;
  if (n === 2) return noisy < 1 && mean >= 0.85;
  if (noisy === 1 && n <= 5) return false;
  const mush = chars.filter((c) => c === 'E' || c === 'I' || c === UNKNOWN).length / n;
  if (mush >= 0.5 && mean < 0.85) return false;
  return true;
}

export { encode };
