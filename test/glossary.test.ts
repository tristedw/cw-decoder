import { describe, it, expect } from 'vitest';
import { meaning } from '../src/decode/glossary';

describe('plain english', () => {
  it('spells out contest shorthand', () => {
    expect(meaning('5NN').say).toMatch(/599/);
    expect(meaning('TU').say).toBe('thank you');
    expect(meaning('CQ').say).toBe('calling anyone');
  });

  it('reads cut numbers after a report', () => {
    expect(meaning('TT', '5NN').say).toBe('00');
    expect(meaning('N', '5NN').say).toBe('9');
    expect(meaning('5NN31').say).toBe('599, 31');
    // a lone T anywhere else is left alone
    expect(meaning('T').kind).toBe('plain');
  });

  it('names calls with their country', () => {
    const m = meaning('VE7NW');
    expect(m.kind).toBe('call');
    expect(m.why).toMatch(/Canada/);
    expect(meaning('TUWH7T').say).toBe('thank you, WH7T');
  });
});
