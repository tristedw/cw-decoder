import { isCallsign } from './callsign';
import { countryOf } from './prefix';
import { readNumber } from './contest';

// What a CW word means in plain English, and why it is sent that way.
export type Meaning = { say: string; why: string; kind: 'term' | 'call' | 'number' | 'plain' };

type Entry = [say: string, why: string];

const TERMS: Record<string, Entry> = {
  CQ: ['calling anyone', 'CQ is a general call, any station can answer.'],
  TEST: ['contest', 'Sent after CQ during a contest so people know it is a quick exchange, not a chat.'],
  DE: ['from', 'DE is French for "from". It goes in front of the sender\'s own call.'],
  K: ['over to you', 'K means the sender is done and anyone may go ahead.'],
  KN: ['over, only you', 'KN means go ahead, but only the station being worked.'],
  '<KN>': ['over, only you', 'The KN prosign, sent as one character. Go ahead, only the station being worked.'],
  '<AR>': ['end of message', 'The AR prosign, sent as one character. Marks the end of a message.'],
  '<SK>': ['end of contact', 'The SK prosign, sent as one character. The contact is over.'],
  '<BT>': ['new paragraph', 'The BT prosign, a break between parts of a message. Also written as =.'],
  '<AS>': ['wait', 'The AS prosign, sent as one character. Stand by a moment.'],
  R: ['got it', 'R is "roger", the last message came through fine.'],
  RR: ['got it', 'Roger roger, everything came through.'],
  TU: ['thank you', 'Short for thank you. In a contest it also means the contact is done and the next station can call.'],
  TNX: ['thanks', 'Short for thanks.'],
  TKS: ['thanks', 'Short for thanks.'],
  '73': ['best regards', '73 is the standard friendly sign off between hams.'],
  '88': ['love and kisses', 'An old friendly sign off, usually to a family member.'],
  '72': ['best regards, low power', '73 for people running low power, QRP.'],
  '5NN': ['599, perfect signal', 'A signal report of 599: readability 5 of 5, strength 9 of 9, tone 9 of 9. Contesters send N for 9 to save time, so 5NN is 599. Almost everyone sends it no matter how the signal really is.'],
  '599': ['599, perfect signal', 'Readability 5 of 5, strength 9 of 9, tone 9 of 9.'],
  '5NNN': ['599, perfect signal', '5NN with an extra N, a slip of the key or a decode with one N too many. Still 599.'],
  RST: ['signal report', 'Readability, strength and tone, like 599.'],
  UR: ['your', 'Short for your.'],
  ES: ['and', 'ES is CW shorthand for and.'],
  GM: ['good morning', 'Short for good morning.'],
  GA: ['good afternoon', 'Short for good afternoon. Also used to mean go ahead.'],
  GE: ['good evening', 'Short for good evening.'],
  OM: ['old man', 'A friendly way to address another ham, any age.'],
  YL: ['young lady', 'A female operator.'],
  XYL: ['wife', 'Ex young lady, an operator\'s wife.'],
  FB: ['fine business, great', 'FB means excellent.'],
  HW: ['how copy?', 'How do you copy me?'],
  CPY: ['copy', 'Short for copy, as in received.'],
  CUL: ['see you later', 'Short for see you later.'],
  BK: ['back to you', 'Break, handing back for a quick reply.'],
  CL: ['closing station', 'The sender is going off the air.'],
  AGN: ['again', 'Please send that again.'],
  '?': ['say again?', 'A question mark on its own asks for a repeat.'],
  PSE: ['please', 'Short for please.'],
  SRI: ['sorry', 'Short for sorry.'],
  NR: ['number', 'Short for number, the serial number in an exchange.'],
  NAME: ['name', 'Name follows.'],
  OP: ['operator', 'The person at the key.'],
  QTH: ['my location', 'Q code for location. My QTH is... means I am at...'],
  QRZ: ['who is calling?', 'Q code, who is calling me? Sent when the call did not come through.'],
  QSL: ['confirmed', 'Q code, I confirm receipt. Also the card or log entry that confirms a contact.'],
  QRL: ['is this frequency busy?', 'Q code, sent before calling CQ to check nobody is using the frequency.'],
  QRM: ['interference', 'Q code, interference from other stations.'],
  QRN: ['static', 'Q code, natural noise like lightning crashes.'],
  QSB: ['fading', 'Q code, the signal is fading in and out.'],
  QRP: ['low power', 'Q code, running low power, 5 watts or less.'],
  QRO: ['high power', 'Q code, running high power.'],
  QRS: ['send slower', 'Q code, please send more slowly.'],
  QRQ: ['send faster', 'Q code, please send faster.'],
  QSY: ['change frequency', 'Q code, move to another frequency.'],
  QRV: ['ready', 'Q code, I am ready.'],
  QRX: ['wait', 'Q code, please wait.'],
  QSO: ['contact', 'Q code for a contact between two stations.'],
  WX: ['weather', 'Short for weather.'],
  ANT: ['antenna', 'Short for antenna.'],
  RIG: ['radio', 'The radio being used.'],
  PWR: ['power', 'Transmit power.'],
  DX: ['long distance', 'A far away station or contact.'],
  HI: ['(laughs)', 'HI in CW is a laugh.'],
  EE: ['dit dit, bye', 'Two dits, a quick friendly goodbye.'],
  TT: ['00', 'Cut numbers, T is 0. Often a zone or serial like 00.'],
  ABT: ['about', 'Short for about.'],
  BCNU: ['be seeing you', 'Short for be seeing you.'],
  GL: ['good luck', 'Short for good luck.'],
  NW: ['now', 'Short for now.'],
  HR: ['here', 'Short for here.'],
};

const CUT_NOTE = 'Contesters swap some digits for letters to send them faster: T is 0, N is 9, A is 1, E is 5, U is 2, O is 0.';

// prev is the word before, for numbers that only mean something in context
export function meaning(word: string, prev = ''): Meaning {
  const w = word.toUpperCase();
  const t = TERMS[w];
  // a lone T, N, E and so on right after 5NN is a cut zone, not a term
  const afterReport = /^(5NN|599|5NNN)$/.test(prev);
  if (t && !(afterReport && /^[TNAEUO]+$/.test(w) && w !== 'TU')) return { say: t[0], why: t[1], kind: 'term' };

  // 5NN31 and the like, report and zone run together
  const glued = /^(5NN|599)([0-9TNAEUO]{1,4})$/.exec(w);
  if (glued) {
    const n = readNumber(glued[2]);
    if (n !== null) return { say: `599, ${n}`, why: `Signal report 599 run together with ${n}, the zone or serial number in the exchange. ${CUT_NOTE}`, kind: 'number' };
  }

  if (/^[0-9]+$/.test(w)) {
    if (afterReport) return { say: w, why: 'The rest of the contest exchange, usually a CQ zone or a serial number.', kind: 'number' };
    return { say: w, why: 'A number. In a contest usually the zone or serial number.', kind: 'number' };
  }
  if (afterReport) {
    const n = readNumber(w);
    if (n !== null && n !== w) return { say: n, why: `${w} in cut numbers is ${n}, the zone or serial number. ${CUT_NOTE}`, kind: 'number' };
  }

  // TU and a call run together, TUWH7T
  const tu = /^TU([A-Z0-9/]{3,})$/.exec(w);
  if (tu && isCallsign(tu[1])) {
    const c = countryOf(tu[1]);
    return { say: `thank you, ${tu[1]}`, why: `TU and a call sent without a gap. Thank you, this is ${tu[1]}${c ? ` in ${c}` : ''}.`, kind: 'term' };
  }

  if (isCallsign(w)) {
    const c = countryOf(w);
    return { say: w, why: c ? `A callsign, from ${c}.` : 'A callsign.', kind: 'call' };
  }
  return { say: w, why: '', kind: 'plain' };
}
