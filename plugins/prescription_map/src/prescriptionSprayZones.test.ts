import * as turf from '@turf/turf';
import { describe, expect, it } from 'vitest';
import { zoneAreaHa } from './prescriptionMapGeometry';
import { expandGeometryToMinArea, zonesForSpray } from './prescriptionSprayZones';

function areaM2(geom: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  return turf.area({ type: 'Feature', properties: {}, geometry: geom });
}
import type { PrescriptionMapDoc, PrescriptionZone } from './prescriptionMapTypes';

const paddock: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [115.07, -33.92],
      [115.08, -33.92],
      [115.08, -33.91],
      [115.07, -33.91],
      [115.07, -33.92],
    ],
  ],
};

const tiny: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [115.071, -33.919],
      [115.071002, -33.919],
      [115.071002, -33.918998],
      [115.071, -33.918998],
      [115.071, -33.919],
    ],
  ],
};

function zone(geo: GeoJSON.Polygon, rate: number | null, base = false): PrescriptionZone {
  return {
    id: base ? 'base' : 'spot',
    label: base ? 'Zone 1' : 'Spot',
    groupId: null,
    rate,
    value: null,
    isPaddockBase: base,
    geojson: geo,
  };
}

function map(partial: Partial<PrescriptionMapDoc> & { zones: PrescriptionZone[] }): PrescriptionMapDoc {
  return {
    id: 'pm_1',
    name: 'spray',
    folder: 'Rx_maps',
    paddockId: 'airstrip',
    kind: 'prescription',
    productLabel: 'Knock',
    rateUnit: 'L/ha',
    productUnit: 'L',
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
    ...partial,
  };
}

describe('prescriptionSprayZones', () => {
  it('expands a tiny outline to the minimum zone size', () => {
    const before = areaM2(tiny);
    expect(before).toBeLessThan(1);
    const expanded = expandGeometryToMinArea(tiny, 4, paddock);
    expect(expanded).toBeTruthy();
    expect(areaM2(expanded!)).toBeGreaterThan(3.5);
  });

  it('leaves a pure spot map without a paddock blanket when the base rate is empty', () => {
    const zones = zonesForSpray(
      map({ spot: true, blanketRate: null, zones: [zone(tiny, 40)] }),
      paddock
    );
    expect(zones).toHaveLength(1);
    expect(zones[0].isPaddockBase).toBeFalsy();
  });

  it('adds a paddock blanket when a base rate is set', () => {
    const zones = zonesForSpray(
      map({ spot: true, blanketRate: 15, minZoneAreaM2: 4, zones: [zone(tiny, 40)] }),
      paddock
    );
    expect(zones[0].isPaddockBase).toBe(true);
    expect(zones[0].label).toBe('Paddock');
    expect(zones[0].rate).toBe(15);
    expect(zones[1].rate).toBe(40);
    expect(zoneAreaHa(zones[0].geojson)).toBeLessThan(zoneAreaHa(paddock));
    expect(areaM2(zones[1].geojson)).toBeGreaterThan(3.5);
  });

  it('dissolves overlapping expanded patches so area is not double-counted', () => {
    const neighbour: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [115.071001, -33.919],
          [115.071003, -33.919],
          [115.071003, -33.918998],
          [115.071001, -33.918998],
          [115.071001, -33.919],
        ],
      ],
    };
    const zones = zonesForSpray(
      map({
        spot: true,
        minZoneAreaM2: 4,
        zones: [
          { ...zone(tiny, 40), id: 'a' },
          { ...zone(neighbour, 40), id: 'b' },
        ],
      }),
      paddock
    );
    const summed = zones.reduce((sum, item) => sum + areaM2(item.geojson), 0);
    const separate =
      areaM2(expandGeometryToMinArea(tiny, 4, paddock)!) +
      areaM2(expandGeometryToMinArea(neighbour, 4, paddock)!);
    expect(summed).toBeLessThan(separate - 0.2);
  });
});
