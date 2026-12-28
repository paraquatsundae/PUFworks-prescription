import { describe, expect, it } from 'vitest';
import { areaBandIndex, percentileAreaBreaks, zoneAreaM2, zonesAfterAreaBreaks } from './areaZoneBreaks';
import type { PrescriptionZone } from './prescriptionMapTypes';

function square(sizeDeg: number, id: string): PrescriptionZone {
  const origin = 115.071;
  const south = -33.919;
  return {
    id,
    label: id,
    groupId: null,
    rate: null,
    value: null,
    isPaddockBase: false,
    geojson: {
      type: 'Polygon',
      coordinates: [
        [
          [origin, south],
          [origin + sizeDeg, south],
          [origin + sizeDeg, south + sizeDeg],
          [origin, south + sizeDeg],
          [origin, south],
        ],
      ],
    },
  };
}

describe('areaZoneBreaks', () => {
  it('places percentile breaks between the smallest and largest outlines', () => {
    const breaks = percentileAreaBreaks([1, 2, 3, 4, 5, 6], 3);
    expect(breaks).toHaveLength(2);
    expect(breaks[0]).toBeLessThan(breaks[1]);
    expect(areaBandIndex(1, breaks)).toBe(0);
    expect(areaBandIndex(6, breaks)).toBe(2);
  });

  it('groups outlines of similar area into one rate zone each', () => {
    const small = square(0.00001, 'small');
    const medium = square(0.00004, 'medium');
    const large = square(0.0001, 'large');
    const areas = [small, medium, large].map((zone) => zoneAreaM2(zone.geojson));
    expect(areas[0]).toBeLessThan(areas[1]);
    expect(areas[1]).toBeLessThan(areas[2]);

    const next = zonesAfterAreaBreaks([small, medium, large], [areas[0] + 0.01, areas[1] + 0.01]);
    expect(next).toHaveLength(3);
    expect(next.every((zone) => zone.geojson.type === 'Polygon')).toBe(true);
    expect(next.map((zone) => zone.label)).toEqual(['Zone 1', 'Zone 2', 'Zone 3']);
  });

  it('combines every outline in a band into one MultiPolygon zone', () => {
    const a = square(0.00001, 'a');
    const b = square(0.000012, 'b');
    const large = square(0.0001, 'large');
    const next = zonesAfterAreaBreaks([a, b, large], [zoneAreaM2(large.geojson) / 2]);
    expect(next).toHaveLength(2);
    const combined = next.find((zone) => zone.geojson.type === 'MultiPolygon');
    expect(combined?.geojson.type).toBe('MultiPolygon');
    if (combined?.geojson.type === 'MultiPolygon') {
      expect(combined.geojson.coordinates).toHaveLength(2);
    }
  });
});
