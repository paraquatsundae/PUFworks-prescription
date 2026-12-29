import { describe, expect, it } from 'vitest';
import {
  PROJECTED_COORDINATES_MESSAGE,
  assertWgs84Geometry,
  geojsonToWgs84,
  looksLikeLonLat,
  projectedBoundsToWgs84,
  projectToWgs84,
} from './wgs84';

describe('wgs84', () => {
  it('converts a UTM 51S point on the Airstrip paddock to longitude and latitude', () => {
    const [lon, lat] = projectToWgs84(313672.42, 6281866.16, 32751);
    expect(looksLikeLonLat(lon, lat)).toBe(true);
    expect(lon).toBeGreaterThan(120.9);
    expect(lon).toBeLessThan(121.1);
    expect(lat).toBeGreaterThan(-33.7);
    expect(lat).toBeLessThan(-33.5);
  });

  it('reprojects a Survey GeoJSON collection that still carries UTM coordinates', () => {
    const [easting, northing] = [313672.42, 6281866.16];
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { obj_uid: 'A:1' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [easting, northing],
                [easting + 2, northing],
                [easting + 2, northing + 2],
                [easting, northing + 2],
                [easting, northing],
              ],
            ],
          },
        },
      ],
    };
    (fc as GeoJSON.FeatureCollection & { crs: unknown }).crs = {
      type: 'name',
      properties: { name: 'EPSG:32751' },
    };
    const converted = geojsonToWgs84(fc);
    const ring = (converted.features[0].geometry as GeoJSON.Polygon).coordinates[0][0];
    expect(looksLikeLonLat(ring[0], ring[1])).toBe(true);
  });

  it('leaves longitude and latitude unchanged', () => {
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [120.99, -33.59],
                [121.0, -33.59],
                [121.0, -33.58],
                [120.99, -33.58],
                [120.99, -33.59],
              ],
            ],
          },
        },
      ],
    };
    expect(geojsonToWgs84(fc)).toBe(fc);
  });

  it('refuses projected coordinates when the coordinate system is missing', () => {
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [313672, 6281866],
                [313674, 6281866],
                [313674, 6281868],
                [313672, 6281868],
                [313672, 6281866],
              ],
            ],
          },
        },
      ],
    };
    expect(() => geojsonToWgs84(fc)).toThrow(PROJECTED_COORDINATES_MESSAGE);
  });

  it('places a UTM raster by converting its corners to WGS 84', () => {
    const bounds = projectedBoundsToWgs84([313000, 6281500, 314200, 6282500], 32751);
    expect(bounds).not.toBeNull();
    expect(bounds?.[0][1]).toBeGreaterThan(120.9);
    expect(bounds?.[1][0]).toBeLessThan(-33.5);
  });

  it('refuses a John Deere export whose zones are still in metres', () => {
    expect(() =>
      assertWgs84Geometry({
        type: 'Polygon',
        coordinates: [
          [
            [313672, 6281866],
            [313674, 6281866],
            [313674, 6281868],
            [313672, 6281866],
          ],
        ],
      })
    ).toThrow(/WGS 84/);
  });
});
