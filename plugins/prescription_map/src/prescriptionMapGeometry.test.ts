import { describe, expect, it } from 'vitest';
import {
  addDrawnZoneToMap,
  addHueZonesToMap,
  reconcilePrescriptionZones,
  zoneAreaHa,
} from './prescriptionMapGeometry';
import { geometriesForHueBands } from './traceColorZones';
import { zoneColorFromHue } from './prescriptionZoneColors';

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

const inner: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [115.071, -33.919],
      [115.075, -33.919],
      [115.075, -33.915],
      [115.071, -33.915],
      [115.071, -33.919],
    ],
  ],
};

describe('prescriptionMapGeometry', () => {
  it('creates Zone 1 covering paddock', () => {
    const zones = reconcilePrescriptionZones([], paddock);
    expect(zones).toHaveLength(1);
    expect(zones[0].label).toBe('Zone 1');
    expect(zones[0].isPaddockBase).toBe(true);
    expect(zoneAreaHa(zones[0].geojson)).toBeGreaterThan(0);
  });

  it('shrinks Zone 1 when a sub-zone is added', () => {
    const after = addDrawnZoneToMap([], paddock, inner, 'prescription');
    const base = after.find((z) => z.isPaddockBase);
    expect(base).toBeTruthy();
    expect(after.length).toBeGreaterThan(1);
    const baseArea = base ? zoneAreaHa(base.geojson) : 0;
    const paddockArea = zoneAreaHa(paddock);
    expect(baseArea).toBeLessThan(paddockArea);
  });

  it('keeps the colour passed in for a drawn zone', () => {
    const after = addDrawnZoneToMap([], paddock, inner, 'prescription', {
      fill: '#22c55e',
      stroke: '#15803d',
    });
    const drawn = after.find((zone) => !zone.isPaddockBase);
    expect(drawn?.color).toEqual({ fill: '#22c55e', stroke: '#15803d' });
  });

  it('splits overlapping drawn zones into a third zone', () => {
    const overlap: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [115.072, -33.918],
          [115.074, -33.918],
          [115.074, -33.916],
          [115.072, -33.916],
          [115.072, -33.918],
        ],
      ],
    };
    const a: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [115.071, -33.919],
          [115.0735, -33.919],
          [115.0735, -33.916],
          [115.071, -33.916],
          [115.071, -33.919],
        ],
      ],
    };
    const b: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [115.0725, -33.9185],
          [115.076, -33.9185],
          [115.076, -33.9155],
          [115.0725, -33.9155],
          [115.0725, -33.9185],
        ],
      ],
    };
    void overlap;
    let zones = reconcilePrescriptionZones([], paddock);
    zones = addDrawnZoneToMap(zones, paddock, a, 'prescription');
    zones = addDrawnZoneToMap(zones, paddock, b, 'prescription');
    const drawn = zones.filter((z) => !z.isPaddockBase);
    expect(drawn.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps each hue breakpoint interval as one drawn zone', () => {
    const width = 80;
    const height = 80;
    const data = new Uint8ClampedArray(width * height * 4);
    const blob = (cx: number, cy: number, r: number, rgb: [number, number, number]) => {
      for (let y = cy - r; y <= cy + r; y += 1) {
        for (let x = cx - r; x <= cx + r; x += 1) {
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
          const i = (y * width + x) * 4;
          data[i] = rgb[0];
          data[i + 1] = rgb[1];
          data[i + 2] = rgb[2];
          data[i + 3] = 255;
        }
      }
    };
    blob(20, 20, 10, [220, 30, 20]);
    blob(32, 20, 10, [220, 200, 20]);
    blob(26, 32, 10, [40, 140, 50]);
    blob(50, 50, 10, [220, 30, 20]);
    blob(58, 42, 10, [220, 200, 20]);
    const bands = geometriesForHueBands({
      data,
      width,
      height,
      bounds: [
        [-33.92, 115.07],
        [-33.91, 115.08],
      ],
      breaks: [40, 80],
      minPixels: 8,
    });
    expect(bands).toHaveLength(3);
    const zones = addHueZonesToMap(
      reconcilePrescriptionZones([], paddock),
      paddock,
      bands.map((band) => ({ geom: band.geom, color: zoneColorFromHue(band.hue) })),
      'prescription'
    );
    const drawn = zones.filter((z) => !z.isPaddockBase);
    expect(drawn).toHaveLength(3);
  });

  it('keeps speckled yield and NDVI hue bands as one zone each', () => {
    const width = 64;
    const height = 64;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const stripe = Math.floor(x / 3) % 3;
        const rgb =
          stripe === 0 ? [220, 30, 20] : stripe === 1 ? [220, 200, 20] : [40, 140, 50];
        data[i] = rgb[0];
        data[i + 1] = rgb[1];
        data[i + 2] = rgb[2];
        data[i + 3] = 255;
      }
    }
    // Isolated speckles of each band, like a yield map.
    const speckle = (x: number, y: number, rgb: [number, number, number]) => {
      const i = (y * width + x) * 4;
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
    };
    speckle(1, 1, [220, 30, 20]);
    speckle(2, 2, [220, 200, 20]);
    speckle(3, 3, [40, 140, 50]);
    const bands = geometriesForHueBands({
      data,
      width,
      height,
      bounds: [
        [-33.92, 115.07],
        [-33.91, 115.08],
      ],
      breaks: [40, 80],
    });
    expect(bands).toHaveLength(3);
    const zones = addHueZonesToMap(
      reconcilePrescriptionZones([], paddock),
      paddock,
      bands.map((band) => ({ geom: band.geom, color: zoneColorFromHue(band.hue) })),
      'prescription'
    );
    expect(zones.filter((z) => !z.isPaddockBase)).toHaveLength(3);
  });

  it('drops hue bands that sit outside the paddock', () => {
    const outside: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [115.2, -33.8],
          [115.21, -33.8],
          [115.21, -33.79],
          [115.2, -33.79],
          [115.2, -33.8],
        ],
      ],
    };
    const zones = addHueZonesToMap(
      reconcilePrescriptionZones([], paddock),
      paddock,
      [{ geom: outside, color: zoneColorFromHue(20) }],
      'prescription'
    );
    expect(zones.filter((z) => !z.isPaddockBase)).toHaveLength(0);
  });
});