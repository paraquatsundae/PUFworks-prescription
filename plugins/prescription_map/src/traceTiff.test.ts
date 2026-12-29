import { describe, expect, it } from 'vitest';
import { isTiffFile, leafletBoundsFromGeoTiff } from './traceTiff';

describe('traceTiff', () => {
  it('recognises tiff names even when the browser leaves the type blank', () => {
    expect(isTiffFile({ name: 'block.tif', type: '' })).toBe(true);
    expect(isTiffFile({ name: 'block.TIFF', type: 'application/octet-stream' })).toBe(true);
    expect(isTiffFile({ name: 'block.jpg', type: 'image/jpeg' })).toBe(false);
  });

  it('places a longitude-latitude tiff on its own bounds', () => {
    const bounds = leafletBoundsFromGeoTiff(
      [115.07, -33.92, 115.08, -33.91],
      { GeographicTypeGeoKey: 4326 }
    );
    expect(bounds).toEqual([
      [-33.92, 115.07],
      [-33.91, 115.08],
    ]);
  });

  it('converts a UTM raster grid to longitude and latitude', () => {
    const bounds = leafletBoundsFromGeoTiff(
      [313000, 6281500, 314200, 6282500],
      { ProjectedCSTypeGeoKey: 32751 }
    );
    expect(bounds).not.toBeNull();
    expect(bounds?.[0][1]).toBeGreaterThan(120.9);
    expect(bounds?.[0][1]).toBeLessThan(121.1);
    expect(bounds?.[0][0]).toBeGreaterThan(-33.7);
    expect(bounds?.[1][0]).toBeLessThan(-33.5);
  });

  it('does not treat an unknown projected grid as longitude and latitude', () => {
    expect(
      leafletBoundsFromGeoTiff([400000, 6200000, 401000, 6201000], { ProjectedCSTypeGeoKey: 3857 })
    ).toBeNull();
  });
});