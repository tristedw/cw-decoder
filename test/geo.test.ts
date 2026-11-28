import { describe, it, expect } from 'vitest';
import { beam, gridToLatLon, path, placeOf } from '../src/decode/geo';

describe('geo', () => {
  it('reads grid squares', () => {
    const [lat, lon] = gridToLatLon('DN09')!;
    expect(lat).toBeCloseTo(49.5, 1);
    expect(lon).toBeCloseTo(-119, 1);
    expect(gridToLatLon('dn09ax')).not.toBeNull();
    expect(gridToLatLon('ZZ99')).toBeNull();
    expect(gridToLatLon('DN0')).toBeNull();
  });

  it('works out headings and distances', () => {
    // Kelowna to London is about 7400 km, a bit east of north
    const p = path([49.9, -119.5], [51.5, -0.1]);
    expect(p.km).toBeGreaterThan(7200);
    expect(p.km).toBeLessThan(7600);
    expect(p.deg).toBeGreaterThan(20);
    expect(p.deg).toBeLessThan(45);
  });

  it('places calls by district', () => {
    expect(placeOf('W1AW')!.lon).toBeGreaterThan(-75);
    expect(placeOf('K6XX')!.lon).toBeLessThan(-115);
    expect(placeOf('TI8X')!.country).toBe('Costa Rica');
    expect(placeOf('VE7NW')!.cont).toBe('NA');
  });

  it('formats a beam line', () => {
    const home = gridToLatLon('DN09');
    expect(beam('G4ABC', home)).toMatch(/^\d+\u00b0, \d+ km$/);
    expect(beam('VE7NW', gridToLatLon('CN89'))).toBe('local');
    expect(beam('G4ABC', null)).toBe('');
  });
});
