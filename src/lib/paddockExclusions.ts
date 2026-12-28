import * as turf from '@turf/turf';

/** Parse stringified GeoJSON and unwrap one nesting level. */
export function parsePossiblyStringifiedGeojson(raw: unknown): unknown {
  let geo: unknown = raw;
  for (let i = 0; i < 2; i++) {
    if (typeof geo !== 'string') break;
    const s = geo.trim();
    if (!s) return null;
    try {
      geo = JSON.parse(s);
    } catch {
      return null;
    }
  }
  return geo;
}

export function asFeature(
  geo: unknown
): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null {
  const parsed = parsePossiblyStringifiedGeojson(geo);
  if (!parsed || typeof parsed !== 'object') return null;
  const g = parsed as {
    type?: string;
    geometry?: { type?: string; coordinates?: unknown };
    coordinates?: unknown;
    features?: unknown[];
  };

  let feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null = null;

  if (g.type === 'Feature' && g.geometry) {
    const gt = g.geometry.type;
    if (gt !== 'Polygon' && gt !== 'MultiPolygon') return null;
    feature = parsed as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
    feature = {
      type: 'Feature',
      properties: {},
      geometry: parsed as GeoJSON.Polygon | GeoJSON.MultiPolygon,
    };
  } else if (g.type === 'FeatureCollection' && Array.isArray(g.features)) {
    for (const f of g.features) {
      const inner = asFeature(f);
      if (inner) {
        feature = inner;
        break;
      }
    }
  }

  if (!feature) return null;

  try {
    return turf.rewind(feature, { mutate: false }) as GeoJSON.Feature<
      GeoJSON.Polygon | GeoJSON.MultiPolygon
    >;
  } catch {
    return feature;
  }
}
