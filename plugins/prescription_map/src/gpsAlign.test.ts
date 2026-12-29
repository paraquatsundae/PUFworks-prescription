import { describe, expect, it } from 'vitest';
import {
  averageGpsPoint,
  averagePassShift,
  formatShift,
  headingLabel,
  metresBetween,
  parseGpsCoordinate,
  parseGpsFields,
  parseHeading,
  shiftDistanceM,
  shiftMapDoc,
  shiftPaddockGeojson,
  shiftPoint,
  shiftPolygon,
} from './gpsAlign';
import type { PrescriptionMapDoc } from './prescriptionMapTypes';

describe('gpsAlign', () => {
  it('reads a pasted boom-spray lat/lon pair', () => {
    expect(parseGpsCoordinate('-33.92491234, 115.07561234')).toEqual({
      lat: -33.92491234,
      lon: 115.07561234,
    });
    expect(parseGpsCoordinate('33.92491234 S 115.07561234 E')).toEqual({
      lat: -33.92491234,
      lon: 115.07561234,
    });
    expect(parseGpsFields('-33.9249', '115.0756')).toEqual({ lat: -33.9249, lon: 115.0756 });
  });

  it('reads degrees minutes seconds from a sprayer screen', () => {
    const point = parseGpsCoordinate(`33°55'29.68"S, 115°04'32.21"E`);
    expect(point).not.toBeNull();
    expect(point!.lat).toBeCloseTo(-33.924911, 5);
    expect(point!.lon).toBeCloseTo(115.075614, 5);
  });

  it('moves a point by a known ground offset', () => {
    const start = { lat: -33.92, lon: 115.07 };
    const moved = shiftPoint(start, { eastM: 10, northM: -4 });
    const back = metresBetween(start, moved);
    expect(back.eastM).toBeCloseTo(10, 5);
    expect(back.northM).toBeCloseTo(-4, 5);
    expect(shiftDistanceM(back)).toBeCloseTo(Math.hypot(10, 4), 5);
  });

  it('shifts every polygon vertex and keeps the paddock GeoJSON shape', () => {
    const polygon: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [115.07, -33.92],
          [115.08, -33.92],
          [115.08, -33.91],
          [115.07, -33.92],
        ],
      ],
    };
    const shifted = shiftPolygon(polygon, { eastM: 5, northM: 5 });
    expect(shifted.type).toBe('Polygon');
    if (shifted.type !== 'Polygon') return;
    const [lon, lat] = shifted.coordinates[0][0];
    const delta = metresBetween({ lat: -33.92, lon: 115.07 }, { lat, lon });
    expect(delta.eastM).toBeCloseTo(5, 5);
    expect(delta.northM).toBeCloseTo(5, 5);

    const feature = { type: 'Feature' as const, properties: { name: 'A' }, geometry: polygon };
    const movedFeature = shiftPaddockGeojson(feature, { eastM: 5, northM: 0 }) as typeof feature;
    expect(movedFeature.type).toBe('Feature');
    expect(movedFeature.properties.name).toBe('A');
    expect(movedFeature.geometry.coordinates[0][0][0]).not.toBe(115.07);
  });

  it('shifts map zones and a saved trace overlay together', () => {
    const map: PrescriptionMapDoc = {
      id: 'pm1',
      name: 'Rx',
      paddockId: 'pad1',
      kind: 'prescription',
      productLabel: 'Urea',
      rateUnit: 'kg/ha',
      productUnit: 'kg',
      zones: [
        {
          id: 'z1',
          label: 'Zone 1',
          groupId: null,
          rate: 10,
          value: null,
          geojson: {
            type: 'Polygon',
            coordinates: [
              [
                [115.07, -33.92],
                [115.071, -33.92],
                [115.071, -33.919],
                [115.07, -33.92],
              ],
            ],
          },
        },
      ],
      traceOverlay: {
        imageUrl: 'blob:trace',
        storagePath: 'overlay',
        name: 'trace',
        opacity: 0.5,
        lat: -33.92,
        lon: 115.07,
        widthM: 100,
        heightM: 80,
        rotationDeg: 0,
      },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const shifted = shiftMapDoc(map, { eastM: 8, northM: 0 });
    expect(shifted.zones[0].geojson.coordinates[0][0][0]).not.toBe(115.07);
    expect(shifted.traceOverlay?.lon).not.toBe(115.07);
    expect(formatShift({ eastM: 8, northM: -1.5 })).toBe('8.00 m east, 1.50 m south');
  });

  it('averages corrections from passes on different approach headings', () => {
    const mapPoint = { lat: -33.92, lon: 115.07 };
    const north = shiftPoint(mapPoint, { eastM: 2, northM: 6 });
    const south = shiftPoint(mapPoint, { eastM: 2, northM: -2 });
    const east = shiftPoint(mapPoint, { eastM: 8, northM: 2 });
    const west = shiftPoint(mapPoint, { eastM: -4, northM: 2 });
    const passes = [
      { id: 'p1', headingDeg: 0, gps: north },
      { id: 'p2', headingDeg: 180, gps: south },
      { id: 'p3', headingDeg: 90, gps: east },
      { id: 'p4', headingDeg: 270, gps: west },
    ];
    const average = averagePassShift(mapPoint, passes);
    expect(average).not.toBeNull();
    expect(average!.eastM).toBeCloseTo(2, 5);
    expect(average!.northM).toBeCloseTo(2, 5);
    const meanGps = averageGpsPoint(passes);
    expect(meanGps).not.toBeNull();
    expect(parseHeading('sw')).toBe(225);
    expect(parseHeading('370')).toBe(10);
    expect(headingLabel(90)).toBe('E');
  });
});
