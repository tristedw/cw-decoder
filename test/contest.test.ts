import { describe, it, expect } from 'vitest';
import { ContestTracker, readNumber, toAdif, toCsv } from '../src/decode/contest';
import { countryOf } from '../src/decode/prefix';

const RUN = 595;

// feeds a run of words from one station, a second apart
function say(t: ContestTracker, tone: number, text: string, start: { t: number }) {
  for (const w of text.split(' ')) {
    t.push({ text: w, tone, time: start.t });
    start.t += 1000;
  }
}

describe('contest tracker', () => {
  it('follows a run station working a pileup', () => {
    const t = new ContestTracker();
    const clock = { t: 0 };
    say(t, RUN, 'CQ TEST TI8X TI8X', clock);
    say(t, 570, 'K2SE', clock);
    say(t, 640, 'N6TT', clock);
    say(t, RUN, 'K2SE 5NN 7', clock);
    say(t, 570, 'TU 5NN 5', clock);
    say(t, RUN, 'TU TI8X', clock);
    say(t, 600, 'VE7NW', clock);
    say(t, RUN, 'VE7NW 5NN 7', clock);
    say(t, 600, '5NN3', clock);
    say(t, RUN, 'TU TI8X', clock);

    expect(t.run?.call).toBe('TI8X');
    const done = t.qsos.filter((q) => q.done);
    expect(done.map((q) => q.call)).toEqual(['K2SE', 'VE7NW']);
    expect(done[0].sent).toBe('5NN 7');
    expect(done[0].rcvd).toBe('5NN 5');
    expect(done[1].rcvd).toBe('5NN 3');
    // N6TT called but never got worked
    expect(t.pileup(clock.t).map((c) => c.call)).toEqual(['N6TT']);
  });

  it('sorts out the exchange when the caller sits right on the run frequency', () => {
    const t = new ContestTracker();
    const clock = { t: 0 };
    say(t, RUN, 'CQ TEST TI8X', clock);
    say(t, RUN + 5, 'VE7NW', clock);
    say(t, RUN, 'VE7NW 5NN 7', clock);
    say(t, RUN + 5, 'TU 5NN 3', clock);
    say(t, RUN, 'TU TI8X', clock);
    const q = t.qsos.find((x) => x.call === 'VE7NW');
    expect(q?.done).toBe(true);
    expect(q?.sent).toBe('5NN 7');
    expect(q?.rcvd).toBe('5NN 3');
  });

  it('picks up the run station from TU and a call, glued or not', () => {
    const t = new ContestTracker();
    const clock = { t: 0 };
    say(t, RUN, 'TUWH7T', clock);
    expect(t.run?.call).toBe('WH7T');
    say(t, RUN, 'K1MC 5NN 31', clock);
    say(t, 640, '5NN 5', clock);
    say(t, RUN, 'TU WH7T', clock);
    expect(t.qsos.filter((q) => q.done).map((q) => q.call)).toEqual(['K1MC']);
  });

  it('flags a station worked twice as a dupe', () => {
    const t = new ContestTracker();
    const clock = { t: 0 };
    say(t, RUN, 'TEST WH7T', clock);
    for (let i = 0; i < 2; i++) {
      say(t, RUN, 'K1MC 5NN 31', clock);
      say(t, 640, '5NN 5', clock);
      say(t, RUN, 'TU WH7T', clock);
    }
    const done = t.qsos.filter((q) => q.done);
    expect(done.length).toBe(2);
    expect(done[1].dupe).toBe(true);
  });

  it('reads cut numbers in the exchange', () => {
    expect(readNumber('TT1')).toBe('001');
    expect(readNumber('N')).toBe('9');
    expect(readNumber('5')).toBe('5');
    expect(readNumber('TEST')).toBe(null);
  });

  it('exports ADIF and CSV', () => {
    const t = new ContestTracker();
    const clock = { t: Date.UTC(2026, 10, 28, 15, 45, 0) };
    say(t, RUN, 'CQ TEST TI8X', clock);
    say(t, RUN, 'K2SE 5NN 7', clock);
    say(t, 570, '5NN 5', clock);
    say(t, RUN, 'TU', clock);
    const adif = toAdif(t.qsos);
    expect(adif).toContain('<CALL:4>K2SE');
    expect(adif).toContain('<STATION_CALLSIGN:4>TI8X');
    expect(adif).toContain('<QSO_DATE:8>20261128');
    expect(adif).toContain('<SRX_STRING:1>5');
    expect(adif).toContain('<SWL:1>Y');
    expect(toCsv(t.qsos).split('\n')[1]).toContain('TI8X,K2SE,5NN 7,5NN 5');
  });
});

describe('countries', () => {
  it('knows the usual suspects', () => {
    const cases: [string, string][] = [
      ['TI8X', 'Costa Rica'], ['WH7T', 'Hawaii'], ['K2SE', 'USA'], ['VE7NW', 'Canada'],
      ['G4CRO', 'England'], ['PJ2T', 'Curacao'], ['N6TT', 'USA'], ['KL7RA', 'Alaska'],
      ['DL1ABC', 'Germany'], ['IK2XYZ', 'Italy'], ['RA3AA', 'Russia'], ['UA9ABC', 'Asiatic Russia'],
      ['JA1ZZZ', 'Japan'], ['VK2ABC', 'Australia'], ['EA8XX', 'Canary Is'], ['9A1A', 'Croatia'],
      ['F5ABC', 'France'], ['FG5XX', 'Guadeloupe'], ['KP4ABC', 'Puerto Rico'], ['MM0ABC', 'Scotland'],
    ];
    for (const [call, want] of cases) expect(countryOf(call), call).toBe(want);
  });
});
