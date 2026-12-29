/**
 * Keep prescription maps in WGS 84 longitude and latitude.
 * John Deere Operations Center reads those coordinates. Survey products often
 * arrive in UTM metres and must be converted before they are stored or exported.
 */
import proj4 from 'proj4';

const WGS84 = 'EPSG:4326';

export const PROJECTED_COORDINATES_MESSAGE =
  'These coordinates are not longitude and latitude. Export the layer as WGS 84, then import it again.';

export function looksLikeLonLat(lon: number, lat: number): boolean {
  return (
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 90
  );
}

export function utmDefinition(epsg: number): string | null {
  if (epsg >= 32601 && epsg <= 32660) {
    return `+proj=utm +zone=${epsg - 32600} +datum=WGS84 +units=m +no_defs`;
  }
  if (epsg >= 32701 && epsg <= 32760) {
    return `+proj=utm +zone=${epsg - 32700} +south +datum=WGS84 +units=m +no_defs`;
  }
  return null;
}

export function epsgFromCrsName(name: string): number | null {
  const match = /(?:EPSG:+|EPSG::?)(\d{4,5})\b/i.exec(name.trim());
  if (!match) return null;
  const code = Number(match[1]);
  return Number.isFinite(code) ? code : null;
}

function crsNameFromUnknown(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const crs = value as { properties?: { name?: unknown }; name?: unknown };
  if (typeof crs.properties?.name === 'string') return crs.properties.name;
  if (typeof crs.name === 'string') return crs.name;
  return null;
}

export function epsgFromGeoJson(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { crs?: unknown };
  const name = crsNameFromUnknown(record.crs);
  return name ? epsgFromCrsName(name) : null;
}

function firstPosition(coords: unknown): GeoJSON.Position | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return coords as GeoJSON.Position;
  }
  for (const child of coords) {
    const found = firstPosition(child);
    if (found) return found;
  }
  return null;
}

export function firstGeometryPosition(
  geometry: GeoJSON.Geometry | null | undefined
): GeoJSON.Position | null {
  if (!geometry) return null;
  if (geometry.type === 'GeometryCollection') {
    for (const child of geometry.geometries) {
      const found = firstGeometryPosition(child);
      if (found) return found;
    }
    return null;
  }
  return firstPosition(geometry.coordinates);
}

function mapCoordinates(
  coords: unknown,
  convert: (position: GeoJSON.Position) => GeoJSON.Position
): unknown {
  if (!Array.isArray(coords) || coords.length === 0) return coords;
  if (typeof coords[0] === 'number') return convert(coords as GeoJSON.Position);
  return coords.map((child) => mapCoordinates(child, convert));
}

function convertGeometry(
  geometry: GeoJSON.Geometry,
  convert: (position: GeoJSON.Position) => GeoJSON.Position
): GeoJSON.Geometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      type: 'GeometryCollection',
      geometries: geometry.geometries.map((child) => convertGeometry(child, convert)),
    };
  }
  return {
    ...geometry,
    coordinates: mapCoordinates(geometry.coordinates, convert),
  } as GeoJSON.Geometry;
}

function convertFeature(
  feature: GeoJSON.Feature,
  convert: (position: GeoJSON.Position) => GeoJSON.Position
): GeoJSON.Feature {
  return {
    ...feature,
    geometry: feature.geometry ? convertGeometry(feature.geometry, convert) : feature.geometry,
  };
}

export function projectToWgs84(
  easting: number,
  northing: number,
  epsg: number
): [number, number] {
  const definition = utmDefinition(epsg);
  if (!definition) {
    throw new Error(PROJECTED_COORDINATES_MESSAGE);
  }
  const [lon, lat] = proj4(definition, WGS84, [easting, northing]);
  return [lon, lat];
}

export function projectedBoundsToWgs84(
  bbox: number[],
  epsg: number
): [[number, number], [number, number]] | null {
  if (bbox.length < 4) return null;
  const [minX, minY, maxX, maxY] = bbox;
  if (![minX, minY, maxX, maxY].every((n) => Number.isFinite(n))) return null;
  if (!utmDefinition(epsg)) return null;
  const corners = [
    projectToWgs84(minX, minY, epsg),
    projectToWgs84(minX, maxY, epsg),
    projectToWgs84(maxX, minY, epsg),
    projectToWgs84(maxX, maxY, epsg),
  ];
  const lons = corners.map((corner) => corner[0]);
  const lats = corners.map((corner) => corner[1]);
  return [
    [Math.min(...lats), Math.min(...lons)],
    [Math.max(...lats), Math.max(...lons)],
  ];
}

function geometryNeedsProjection(geometry: GeoJSON.Geometry | null | undefined): boolean {
  const position = firstGeometryPosition(geometry);
  if (!position) return false;
  return !looksLikeLonLat(position[0], position[1]);
}

export function geojsonToWgs84<T extends GeoJSON.GeoJSON>(value: T, epsgHint?: number | null): T {
  const epsg = epsgHint ?? epsgFromGeoJson(value);
  const convert = (position: GeoJSON.Position): GeoJSON.Position => {
    if (looksLikeLonLat(position[0], position[1])) return position;
    if (epsg == null) throw new Error(PROJECTED_COORDINATES_MESSAGE);
    const [lon, lat] = projectToWgs84(position[0], position[1], epsg);
    return position.length > 2 ? [lon, lat, position[2]] : [lon, lat];
  };

  if (value.type === 'FeatureCollection') {
    const needs = value.features.some((feature) => geometryNeedsProjection(feature.geometry));
    if (!needs) return value;
    return {
      ...value,
      features: value.features.map((feature) => convertFeature(feature, convert)),
    } as T;
  }
  if (value.type === 'Feature') {
    if (!geometryNeedsProjection(value.geometry)) return value;
    return convertFeature(value, convert) as T;
  }
  if (!geometryNeedsProjection(value)) return value;
  return convertGeometry(value, convert) as T;
}

export function featureCollectionToWgs84(
  collection: GeoJSON.FeatureCollection
): GeoJSON.FeatureCollection {
  return geojsonToWgs84(collection, epsgFromGeoJson(collection));
}

export function assertWgs84Geometry(
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon
): void {
  const position = firstGeometryPosition(geometry);
  if (!position || !looksLikeLonLat(position[0], position[1])) {
    throw new Error(
      'John Deere needs longitude and latitude. Convert this map to WGS 84 before export.'
    );
  }
}
