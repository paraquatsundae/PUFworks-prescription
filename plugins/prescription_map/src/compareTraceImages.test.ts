import { describe, expect, it } from 'vitest';
import { geometryForHighLowImages } from './compareTraceImages';
import { placementFromBounds } from './tracePlacement';
import { addDrawnZoneToMap, reconcilePrescriptionZones } from './prescriptionMapGeometry';

const bounds: [[number, number], [number, number]] = [
  [-33.92, 115.07],
  [-33.91, 115.08],
];
const paddock: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [[[115.07, -33.92], [115.08, -33.92], [115.08, -33.91], [115.07, -33.91], [115.07, -33.92]]],
};

function paint(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number]
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

describe('geometryForHighLowImages', () => {
  it('highlights high biomass over low yield and ignores the rest', () => {
    const width = 40;
    const height = 20;
    const biomass = paint(width, height, (x) => (x < 20 ? [40, 140, 50] : [220, 30, 20]));
    const yieldMap = paint(width, height, (x, y) =>
      x < 12 && y < 10 ? [220, 30, 20] : [40, 140, 50]
    );
    const placement = placementFromBounds(bounds);
    const geom = geometryForHighLowImages({
      high: { pixels: biomass, width, height, bounds, placement },
      low: { pixels: yieldMap, width, height, bounds, placement },
      highHueMin: 80,
      lowHueMax: 40,
    });
    expect(geom).toBeTruthy();
    const zones = addDrawnZoneToMap(
      reconcilePrescriptionZones([], paddock),
      paddock,
      geom!,
      'prescription'
    );
    expect(zones.filter((zone) => !zone.isPaddockBase)).toHaveLength(1);
  });

  it('returns nothing when the high and low areas do not overlap', () => {
    const width = 24;
    const height = 12;
    const biomass = paint(width, height, (x) => (x < 12 ? [40, 140, 50] : [220, 200, 20]));
    const yieldMap = paint(width, height, (x) => (x < 12 ? [40, 140, 50] : [220, 30, 20]));
    const placement = placementFromBounds(bounds);
    const geom = geometryForHighLowImages({
      high: { pixels: biomass, width, height, bounds, placement },
      low: { pixels: yieldMap, width, height, bounds, placement },
      highHueMin: 80,
      lowHueMax: 40,
    });
    expect(geom).toBeNull();
  });
});
