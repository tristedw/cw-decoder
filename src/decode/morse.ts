const CODES: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..',
  J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.',
  S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-',
  5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', '/': '-..-.', '-': '-....-', "'": '.----.',
  ')': '-.--.-', ':': '---...', ';': '-.-.-.', '"': '.-..-.', '@': '.--.-.', '!': '-.-.--',
  _: '..--.-', $: '...-..-',
  // prosigns share codes with = + ( &, listed last so they win the reverse lookup
  '<BT>': '-...-', '<AR>': '.-.-.', '<KN>': '-.--.', '<AS>': '.-...', '<SK>': '...-.-',
  '<HH>': '........',
};

const ALIASES: Record<string, string> = { '=': '-...-', '+': '.-.-.', '(': '-.--.', '&': '.-...' };

const LOOKUP = new Map<string, string>();
for (const [ch, code] of Object.entries(CODES)) LOOKUP.set(code, ch);

export const UNKNOWN = '*';

export function lookup(pattern: string): string {
  return LOOKUP.get(pattern) ?? UNKNOWN;
}

export function encode(token: string): string | undefined {
  const t = token.toUpperCase();
  return CODES[t] ?? ALIASES[t];
}

// splits a word into characters, keeping prosigns like <KN> whole
export function tokenize(word: string): string[] {
  return word.toUpperCase().match(/<[A-Z]{2}>|\S/g) ?? [];
}
