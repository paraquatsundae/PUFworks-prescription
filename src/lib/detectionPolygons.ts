import * as turf from '@turf/turf';

export function polygonAreaM2(geom: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  try {
    return turf.area({ type: 'Feature', properties: {}, geometry: geom });
  } catch {
    return 0;
  }
}

/**
 * Dense outline layers, such as drone vegetation detections, are too small
 * and too numerous to treat as paddock boundaries or spray zones.
 */
export function isDetectionPolygonSet(
  geoms: Array<GeoJSON.Polygon | GeoJSON.MultiPolygon>
): boolean {
  if (geoms.length < 50) return false;
  if (geoms.length >= 1000) return true;
  const areas = geoms.map(polygonAreaM2).sort((a, b) => a - b);
  const median = areas[Math.floor(areas.length / 2)] ?? 0;
  return median < 4;
}
