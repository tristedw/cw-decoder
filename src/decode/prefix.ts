// Rough callsign prefix to country lookup. Covers the places that show up
// most in contests, not the full DXCC list, and ignores the odd special
// event call. Longest matching prefix wins.

const RULES: [RegExp, string][] = [
  // US territories before the general US rule
  [/^[AKNW]H[67]/, 'Hawaii'],
  [/^[AKNW]L7/, 'Alaska'],
  [/^[KNW]P[34]/, 'Puerto Rico'],
  [/^[KNW]P2/, 'US Virgin Is'],
  [/^[AKNW]H2/, 'Guam'],
  [/^[AKNW]H0/, 'Mariana Is'],
  [/^[AKNW]H8/, 'American Samoa'],
  [/^(?:[KNW][0-9]|[KNW][A-Z][0-9]|A[A-L][0-9])/, 'USA'],
  // Russia uses R and UA to UI with the digit picking the region
  [/^(?:R[A-Z]?|U[A-I])2/, 'Kaliningrad'],
  [/^(?:R[A-Z]?|U[A-I])[089]/, 'Asiatic Russia'],
  [/^(?:R[A-Z]?|U[A-I])[0-9]/, 'Russia'],
  // Italy is I plus up to one letter, then the digit
  [/^I[SM]0/, 'Sardinia'],
  [/^I[A-Z]?[0-9]/, 'Italy'],
];

const PREFIXES: Record<string, string> = {
  VE: 'Canada', VA: 'Canada', VY: 'Canada', VO: 'Canada', VX: 'Canada', CY: 'Canada', XM: 'Canada',
  XE: 'Mexico', XF: 'Mexico', '4A': 'Mexico', '6D': 'Mexico',
  TI: 'Costa Rica', TE: 'Costa Rica', TG: 'Guatemala', YN: 'Nicaragua', HP: 'Panama', HR: 'Honduras',
  YS: 'El Salvador', V3: 'Belize', HI: 'Dominican Rep', CO: 'Cuba', CM: 'Cuba', CL: 'Cuba',
  '6Y': 'Jamaica', C6: 'Bahamas', VP9: 'Bermuda', ZF: 'Cayman Is', PJ2: 'Curacao', PJ4: 'Bonaire',
  PJ7: 'Sint Maarten', P4: 'Aruba', '8P': 'Barbados', '9Y': 'Trinidad', '9Z': 'Trinidad',
  FG: 'Guadeloupe', FM: 'Martinique', FS: 'St Martin', J3: 'Grenada', J6: 'St Lucia', J7: 'Dominica',
  J8: 'St Vincent', V2: 'Antigua', V4: 'St Kitts', VP2E: 'Anguilla', VP2M: 'Montserrat', VP2V: 'BVI',
  VP5: 'Turks and Caicos', HH: 'Haiti', KG4: 'Guantanamo',
  LU: 'Argentina', LO: 'Argentina', LW: 'Argentina', AY: 'Argentina', AZ: 'Argentina', L2: 'Argentina',
  PY: 'Brazil', PP: 'Brazil', PQ: 'Brazil', PR: 'Brazil', PS: 'Brazil', PT: 'Brazil', PU: 'Brazil',
  ZV: 'Brazil', ZW: 'Brazil', ZX: 'Brazil', ZY: 'Brazil', ZZ: 'Brazil',
  CE: 'Chile', CA: 'Chile', XQ: 'Chile', '3G': 'Chile', CX: 'Uruguay', CV: 'Uruguay', ZP: 'Paraguay',
  HK: 'Colombia', '5J': 'Colombia', '5K': 'Colombia', YV: 'Venezuela', '4M': 'Venezuela',
  OA: 'Peru', OC: 'Peru', '4T': 'Peru', HC: 'Ecuador', HD: 'Ecuador', CP: 'Bolivia', '8R': 'Guyana',
  PZ: 'Suriname', FY: 'French Guiana',
  G: 'England', M: 'England', '2E': 'England', GM: 'Scotland', MM: 'Scotland', '2M': 'Scotland',
  GW: 'Wales', MW: 'Wales', '2W': 'Wales', GI: 'N Ireland', MI: 'N Ireland', '2I': 'N Ireland',
  GD: 'Isle of Man', MD: 'Isle of Man', GJ: 'Jersey', MJ: 'Jersey', GU: 'Guernsey', MU: 'Guernsey',
  EI: 'Ireland', EJ: 'Ireland', F: 'France', TM: 'France', TK: 'Corsica',
  DL: 'Germany', DA: 'Germany', DB: 'Germany', DC: 'Germany', DD: 'Germany', DF: 'Germany',
  DG: 'Germany', DH: 'Germany', DJ: 'Germany', DK: 'Germany', DM: 'Germany', DO: 'Germany',
  DP: 'Germany', DQ: 'Germany', DR: 'Germany',
  I: 'Italy', IS0: 'Sardinia', IM0: 'Sardinia', EA: 'Spain', EB: 'Spain', EC: 'Spain', ED: 'Spain',
  EE: 'Spain', EF: 'Spain', EG: 'Spain', EH: 'Spain', EA6: 'Balearic Is', EA8: 'Canary Is',
  EA9: 'Ceuta and Melilla', CT: 'Portugal', CS: 'Portugal', CR: 'Portugal', CT3: 'Madeira',
  CU: 'Azores', ON: 'Belgium', OO: 'Belgium', OP: 'Belgium', OQ: 'Belgium', OR: 'Belgium',
  OS: 'Belgium', OT: 'Belgium', PA: 'Netherlands', PB: 'Netherlands', PC: 'Netherlands',
  PD: 'Netherlands', PE: 'Netherlands', PF: 'Netherlands', PG: 'Netherlands', PH: 'Netherlands',
  PI: 'Netherlands', LX: 'Luxembourg', OZ: 'Denmark', OU: 'Denmark', OV: 'Denmark', '5P': 'Denmark',
  '5Q': 'Denmark', OY: 'Faroe Is', OX: 'Greenland', SM: 'Sweden', SA: 'Sweden', SB: 'Sweden',
  SC: 'Sweden', SD: 'Sweden', SE: 'Sweden', SF: 'Sweden', SG: 'Sweden', SH: 'Sweden', SI: 'Sweden',
  SJ: 'Sweden', SK: 'Sweden', SL: 'Sweden', '7S': 'Sweden', '8S': 'Sweden', LA: 'Norway',
  LB: 'Norway', LC: 'Norway', LG: 'Norway', LI: 'Norway', LN: 'Norway', JW: 'Svalbard',
  OH: 'Finland', OF: 'Finland', OG: 'Finland', OI: 'Finland', OH0: 'Aland Is', TF: 'Iceland',
  ES: 'Estonia', YL: 'Latvia', LY: 'Lithuania', SP: 'Poland', SN: 'Poland', SO: 'Poland',
  SQ: 'Poland', SR: 'Poland', '3Z': 'Poland', HF: 'Poland', OK: 'Czech Rep', OL: 'Czech Rep',
  OM: 'Slovakia', HA: 'Hungary', HG: 'Hungary', YO: 'Romania', YP: 'Romania', YQ: 'Romania',
  YR: 'Romania', LZ: 'Bulgaria', SV: 'Greece', SX: 'Greece', SY: 'Greece', SZ: 'Greece',
  J4: 'Greece', SV9: 'Crete', '9A': 'Croatia', S5: 'Slovenia', YU: 'Serbia', YT: 'Serbia',
  E7: 'Bosnia', Z3: 'N Macedonia', '4O': 'Montenegro', ZA: 'Albania', OE: 'Austria',
  HB: 'Switzerland', HE: 'Switzerland', HB0: 'Liechtenstein', '9H': 'Malta', T7: 'San Marino',
  '3A': 'Monaco', C3: 'Andorra', ZB: 'Gibraltar', TA: 'Turkey', TC: 'Turkey', YM: 'Turkey',
  '5B': 'Cyprus', C4: 'Cyprus', '4X': 'Israel', '4Z': 'Israel', ER: 'Moldova',
  UA: 'Russia', UB: 'Russia', UC: 'Russia', UD: 'Russia', UE: 'Russia', UF: 'Russia',
  UG: 'Russia', UH: 'Russia', UI: 'Russia', R: 'Russia', UA2: 'Kaliningrad', RA2: 'Kaliningrad',
  UR: 'Ukraine', US: 'Ukraine', UT: 'Ukraine', UU: 'Ukraine', UV: 'Ukraine', UW: 'Ukraine',
  UX: 'Ukraine', UY: 'Ukraine', UZ: 'Ukraine', EM: 'Ukraine', EN: 'Ukraine', EO: 'Ukraine',
  EW: 'Belarus', EU: 'Belarus', EV: 'Belarus', '4L': 'Georgia', EK: 'Armenia', '4J': 'Azerbaijan',
  '4K': 'Azerbaijan', UN: 'Kazakhstan', UP: 'Kazakhstan', UQ: 'Kazakhstan',
  JA: 'Japan', JE: 'Japan', JF: 'Japan', JG: 'Japan', JH: 'Japan', JI: 'Japan', JJ: 'Japan',
  JK: 'Japan', JL: 'Japan', JM: 'Japan', JN: 'Japan', JO: 'Japan', JP: 'Japan', JQ: 'Japan',
  JR: 'Japan', JS: 'Japan', '7J': 'Japan', '7K': 'Japan', '7L': 'Japan', '7M': 'Japan', '7N': 'Japan',
  '8J': 'Japan', '8N': 'Japan', HL: 'South Korea', DS: 'South Korea', '6K': 'South Korea',
  '6L': 'South Korea', BY: 'China', BA: 'China', BD: 'China', BG: 'China', BH: 'China',
  BI: 'China', BT: 'China', BV: 'Taiwan', BX: 'Taiwan', BU: 'Taiwan', VR2: 'Hong Kong',
  XX9: 'Macau', '9V': 'Singapore', '9M2': 'W Malaysia', '9M6': 'E Malaysia', '9M8': 'E Malaysia',
  YB: 'Indonesia', YC: 'Indonesia', YD: 'Indonesia', YE: 'Indonesia', YF: 'Indonesia',
  YG: 'Indonesia', YH: 'Indonesia', DU: 'Philippines', DV: 'Philippines', DW: 'Philippines',
  DX: 'Philippines', DY: 'Philippines', DZ: 'Philippines', '4I': 'Philippines', HS: 'Thailand',
  E2: 'Thailand', XV: 'Vietnam', '3W': 'Vietnam', VU: 'India', AT: 'India', '8T': 'India',
  '4S': 'Sri Lanka', AP: 'Pakistan', '9N': 'Nepal', A4: 'Oman', A6: 'UAE', A7: 'Qatar',
  A9: 'Bahrain', HZ: 'Saudi Arabia', '7Z': 'Saudi Arabia', '9K': 'Kuwait', EP: 'Iran',
  OD: 'Lebanon', JY: 'Jordan', '4W': 'Timor Leste', UK: 'Uzbekistan', EX: 'Kyrgyzstan',
  EY: 'Tajikistan', EZ: 'Turkmenistan', JT: 'Mongolia',
  VK: 'Australia', AX: 'Australia', VI: 'Australia', ZL: 'New Zealand', ZM: 'New Zealand',
  FK: 'New Caledonia', FO: 'French Polynesia', '3D2': 'Fiji', '5W': 'Samoa', KH8: 'American Samoa',
  T8: 'Palau', V7: 'Marshall Is', V6: 'Micronesia', P2: 'Papua New Guinea', H4: 'Solomon Is',
  YJ: 'Vanuatu', A3: 'Tonga', E5: 'Cook Is', T2: 'Tuvalu', T3: 'Kiribati',
  ZS: 'South Africa', ZR: 'South Africa', ZT: 'South Africa', ZU: 'South Africa',
  V5: 'Namibia', A2: 'Botswana', Z2: 'Zimbabwe', '9J': 'Zambia', '7Q': 'Malawi',
  C9: 'Mozambique', '5H': 'Tanzania', '5Z': 'Kenya', '5X': 'Uganda', ET: 'Ethiopia',
  ST: 'Sudan', SU: 'Egypt', '5A': 'Libya', '3V': 'Tunisia', '7X': 'Algeria', CN: 'Morocco',
  '5T': 'Mauritania', '6W': 'Senegal', C5: 'Gambia', '9L': 'Sierra Leone', EL: 'Liberia',
  TU: 'Ivory Coast', '9G': 'Ghana', '5V': 'Togo', TY: 'Benin', '5N': 'Nigeria', TJ: 'Cameroon',
  TR: 'Gabon', TN: 'Congo', '9Q': 'DR Congo', D2: 'Angola', '5R': 'Madagascar', '3B8': 'Mauritius',
  FR: 'Reunion', S7: 'Seychelles', D4: 'Cape Verde', '3C': 'Equatorial Guinea', ZD7: 'St Helena',
  ZD8: 'Ascension', VP8: 'Falklands', KC4: 'Antarctica',
};

// some prefixes are only a country with a digit after them, F1 is France
// but FG is Guadeloupe. those are handled by trying longer keys first
const KEYS = Object.keys(PREFIXES).sort((a, b) => b.length - a.length);

export function countryOf(call: string): string | null {
  const c = call.toUpperCase().split('/')[0];
  for (const [re, name] of RULES) if (re.test(c)) return name;
  for (const k of KEYS) {
    if (!c.startsWith(k)) continue;
    // a one letter prefix has to be followed by a digit, G4ABC not GX...
    if (k.length === 1 && !/[0-9]/.test(c[1] ?? '')) continue;
    return PREFIXES[k];
  }
  return null;
}
