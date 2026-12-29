import { offsetMetresToLatLon } from '../../weed_rx/src/weedGround';
import type { OrchardBlock } from '../../../src/lib/mapStoreTypes';
import type { PrescriptionMapDoc, PrescriptionZone, TraceOverlayRecord } from './prescriptionMapTypes';
import type { TracePlacement } from './tracePlacement';

const METRES_PER_DEGREE_LAT = 111_320;

export type GpsPoint = {
  lat: number;
  lon: number;
};

export type GpsShift = {
  eastM: number;
  northM: number;
};

export type GpsPass = {
  id: string;
  headingDeg: number;
  gps: GpsPoint;
};

export const APPROACH_HEADINGS = [
  { deg: 0, label: 'N' },
  { deg: 45, label: 'NE' },
  { deg: 90, label: 'E' },
  { deg: 135, label: 'SE' },
  { deg: 180, label: 'S' },
  { deg: 225, label: 'SW' },
  { deg: 270, label: 'W' },
  { deg: 315, label: 'NW' },
] as const;

export const ZERO_SHIFT: GpsShift = { eastM: 0, northM: 0 };

export function shiftIsZero(shift: GpsShift): boolean {
  return Math.abs(shift.eastM) < 1e-9 && Math.abs(shift.northM) < 1e-9;
}

export function addShift(a: GpsShift, b: GpsShift): GpsShift {
  return { eastM: a.eastM + b.eastM, northM: a.northM + b.northM };
}

export function averageShift(shifts: GpsShift[]): GpsShift | null {
  if (shifts.length === 0) return null;
  const sum = shifts.reduce(
    (acc, shift) => ({ eastM: acc.eastM + shift.eastM, northM: acc.northM + shift.northM }),
    { eastM: 0, northM: 0 }
  );
  return { eastM: sum.eastM / shifts.length, northM: sum.northM / shifts.length };
}

export function passCorrection(mapPoint: GpsPoint, pass: GpsPass): GpsShift {
  return metresBetween(mapPoint, pass.gps);
}

export function averagePassShift(mapPoint: GpsPoint, passes: GpsPass[]): GpsShift | null {
  return averageShift(passes.map((pass) => passCorrection(mapPoint, pass)));
}

export function averageGpsPoint(passes: GpsPass[]): GpsPoint | null {
  if (passes.length === 0) return null;
  const lat = passes.reduce((sum, pass) => sum + pass.gps.lat, 0) / passes.length;
  const lon = passes.reduce((sum, pass) => sum + pass.gps.lon, 0) / passes.length;
  return { lat, lon };
}

export function normalizeHeading(deg: number): number {
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

export function headingLabel(deg: number): string {
  const heading = normalizeHeading(deg);
  const nearest = APPROACH_HEADINGS.reduce((best, item) => {
    const delta = Math.min(Math.abs(item.deg - heading), 360 - Math.abs(item.deg - heading));
    const bestDelta = Math.min(Math.abs(best.deg - heading), 360 - Math.abs(best.deg - heading));
    return delta < bestDelta ? item : best;
  });
  const nearestDelta = Math.min(
    Math.abs(nearest.deg - heading),
    360 - Math.abs(nearest.deg - heading)
  );
  if (nearestDelta < 1) return nearest.label;
  return `${Math.round(heading)}°`;
}

export function parseHeading(text: string): number | null {
  const raw = text.trim().toUpperCase();
  if (!raw) return null;
  const named = APPROACH_HEADINGS.find((item) => item.label === raw);
  if (named) return named.deg;
  const value = Number(raw.replace(/°/g, ''));
  if (!Number.isFinite(value)) return null;
  return normalizeHeading(value);
}

export function newPassId(): string {
  return `pass_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/** Ground offset from one WGS84 point to another, in metres. */
export function metresBetween(from: GpsPoint, to: GpsPoint): GpsShift {
  const northM = (to.lat - from.lat) * METRES_PER_DEGREE_LAT;
  const eastM =
    (to.lon - from.lon) * METRES_PER_DEGREE_LAT * Math.cos((from.lat * Math.PI) / 180);
  return { eastM, northM };
}

export function shiftDistanceM(shift: GpsShift): number {
  return Math.hypot(shift.eastM, shift.northM);
}

/** Largest correction accepted. Anything further is treated as a mistyped reading. */
export const MAX_SHIFT_M = 100;

export function shiftTooLarge(shift: GpsShift): boolean {
  return !(shiftDistanceM(shift) <= MAX_SHIFT_M);
}

export function shiftTooLargeMessage(shift: GpsShift): string {
  const distance = shiftDistanceM(shift);
  const shown = distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance)} m`;
  return `That would move the map ${shown}. The limit is ${MAX_SHIFT_M} m. Check the latitude and longitude, including the minus sign or S on the latitude.`;
}

export function invertShift(shift: GpsShift): GpsShift {
  return { eastM: -shift.eastM, northM: -shift.northM };
}

export function shiftPoint(point: GpsPoint, shift: GpsShift): GpsPoint {
  if (shiftIsZero(shift)) return point;
  const [lon, lat] = offsetMetresToLatLon(point.lat, point.lon, shift.eastM, shift.northM);
  return { lat, lon };
}

function shiftPosition(position: GeoJSON.Position, shift: GpsShift): GeoJSON.Position {
  const lon = Number(position[0]);
  const lat = Number(position[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return position;
  const next = shiftPoint({ lat, lon }, shift);
  return position.length > 2 ? [next.lon, next.lat, ...position.slice(2)] : [next.lon, next.lat];
}

function shiftRing(ring: GeoJSON.Position[], shift: GpsShift): GeoJSON.Position[] {
  return ring.map((position) => shiftPosition(position, shift));
}

export function shiftPolygon(
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon,
  shift: GpsShift
): GeoJSON.Polygon | GeoJSON.MultiPolygon {
  if (shiftIsZero(shift)) return geometry;
  if (geometry.type === 'Polygon') {
    return { type: 'Polygon', coordinates: geometry.coordinates.map((ring) => shiftRing(ring, shift)) };
  }
  return {
    type: 'MultiPolygon',
    coordinates: geometry.coordinates.map((polygon) => polygon.map((ring) => shiftRing(ring, shift))),
  };
}

export function shiftZone(zone: PrescriptionZone, shift: GpsShift): PrescriptionZone {
  if (shiftIsZero(shift)) return zone;
  return { ...zone, geojson: shiftPolygon(zone.geojson, shift) };
}

export function shiftZones(zones: PrescriptionZone[], shift: GpsShift): PrescriptionZone[] {
  if (shiftIsZero(shift)) return zones;
  return zones.map((zone) => shiftZone(zone, shift));
}

function shiftUnknownGeometry(raw: unknown, shift: GpsShift): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const value = raw as {
    type?: string;
    geometry?: unknown;
    coordinates?: unknown;
    features?: unknown[];
  };
  if (value.type === 'Feature') {
    return { ...value, geometry: shiftUnknownGeometry(value.geometry, shift) };
  }
  if (value.type === 'FeatureCollection' && Array.isArray(value.features)) {
    return { ...value, features: value.features.map((feature) => shiftUnknownGeometry(feature, shift)) };
  }
  if (value.type === 'Polygon' && Array.isArray(value.coordinates)) {
    return shiftPolygon(value as GeoJSON.Polygon, shift);
  }
  if (value.type === 'MultiPolygon' && Array.isArray(value.coordinates)) {
    return shiftPolygon(value as GeoJSON.MultiPolygon, shift);
  }
  return raw;
}

/** Keep the stored paddock GeoJSON shape, with every vertex moved by the shift. */
export function shiftPaddockGeojson(geojson: unknown, shift: GpsShift): unknown {
  if (shiftIsZero(shift)) return geojson;
  if (typeof geojson === 'string') {
    try {
      return JSON.stringify(shiftUnknownGeometry(JSON.parse(geojson), shift));
    } catch {
      return geojson;
    }
  }
  return shiftUnknownGeometry(geojson, shift);
}

export function shiftBlock(block: OrchardBlock, shift: GpsShift): OrchardBlock {
  if (shiftIsZero(shift)) return block;
  return { ...block, geojson: shiftPaddockGeojson(block.geojson, shift) };
}

export function shiftPlacement(placement: TracePlacement, shift: GpsShift): TracePlacement {
  if (shiftIsZero(shift)) return placement;
  const next = shiftPoint({ lat: placement.lat, lon: placement.lon }, shift);
  return { ...placement, lat: next.lat, lon: next.lon };
}

export function shiftTraceOverlay(
  overlay: TraceOverlayRecord,
  shift: GpsShift
): TraceOverlayRecord {
  if (shiftIsZero(shift)) return overlay;
  const next = shiftPoint({ lat: overlay.lat, lon: overlay.lon }, shift);
  return { ...overlay, lat: next.lat, lon: next.lon };
}

export function shiftMapDoc(map: PrescriptionMapDoc, shift: GpsShift): PrescriptionMapDoc {
  if (shiftIsZero(shift)) return map;
  return {
    ...map,
    zones: shiftZones(map.zones, shift),
    traceOverlay: map.traceOverlay ? shiftTraceOverlay(map.traceOverlay, shift) : map.traceOverlay,
  };
}

function parseHemisphere(token: string): { value: number; hemi: string | null } | null {
  const match = token.trim().match(/^([+-]?\d+(?:\.\d+)?)(?:\s*([NSEWnsew]))?$/);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  return { value, hemi: match[2] ? match[2].toUpperCase() : null };
}

function applyHemisphere(value: number, hemi: string | null, axis: 'lat' | 'lon'): number | null {
  if (!hemi) return value;
  if (axis === 'lat' && (hemi === 'N' || hemi === 'S')) return hemi === 'S' ? -Math.abs(value) : Math.abs(value);
  if (axis === 'lon' && (hemi === 'E' || hemi === 'W')) return hemi === 'W' ? -Math.abs(value) : Math.abs(value);
  return null;
}

function dmsToDecimal(deg: number, min: number, sec: number, hemi: string | null, axis: 'lat' | 'lon'): number | null {
  if (![deg, min, sec].every(Number.isFinite) || min >= 60 || sec >= 60) return null;
  const sign = deg < 0 ? -1 : 1;
  const decimal = sign * (Math.abs(deg) + min / 60 + sec / 3600);
  return applyHemisphere(decimal, hemi, axis);
}

function parseDmsToken(token: string, axis: 'lat' | 'lon'): number | null {
  const cleaned = token.trim().replace(/,/g, ' ');
  const match = cleaned.match(
    /^([+-]?\d+(?:\.\d+)?)\s*[°:\s]\s*(\d+(?:\.\d+)?)\s*['′:\s]?\s*(?:(\d+(?:\.\d+)?)\s*["″]?)?\s*([NSEWnsew])?$/
  );
  if (!match) return null;
  return dmsToDecimal(
    Number(match[1]),
    Number(match[2]),
    match[3] ? Number(match[3]) : 0,
    match[4] ? match[4].toUpperCase() : null,
    axis
  );
}

function inLatRange(lat: number): boolean {
  return lat >= -90 && lat <= 90;
}

function inLonRange(lon: number): boolean {
  return lon >= -180 && lon <= 180;
}

function pointFromLatLon(lat: number, lon: number): GpsPoint | null {
  if (!inLatRange(lat) || !inLonRange(lon)) return null;
  return { lat, lon };
}

/**
 * Read a boom-spray GPS reading. Accepts decimal degrees, optional N/S/E/W,
 * a pasted pair, or degrees-minutes-seconds.
 */
export function parseGpsCoordinate(text: string): GpsPoint | null {
  const raw = text.trim();
  if (!raw) return null;

  if (raw.includes('°') || raw.includes("'") || raw.includes('′') || raw.includes('"') || raw.includes('″')) {
    const dmsPair = raw.split(/\s*[,;]\s*/);
    if (dmsPair.length === 2) {
      const lat = parseDmsToken(dmsPair[0], 'lat') ?? parseDmsToken(dmsPair[0], 'lon');
      const lon = parseDmsToken(dmsPair[1], 'lon') ?? parseDmsToken(dmsPair[1], 'lat');
      if (lat != null && lon != null) {
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
        if (Math.abs(lon) <= 90 && Math.abs(lat) <= 180) return { lat: lon, lon: lat };
      }
    }
  }

  const pair = raw.split(/[,;\s]+/).filter(Boolean);
  if (pair.length === 2) {
    const first = parseHemisphere(pair[0]);
    const second = parseHemisphere(pair[1]);
    if (first && second) {
      const latFirst = applyHemisphere(first.value, first.hemi, 'lat');
      const lonSecond = applyHemisphere(second.value, second.hemi, 'lon');
      if (latFirst != null && lonSecond != null && inLatRange(latFirst) && inLonRange(lonSecond)) {
        return { lat: latFirst, lon: lonSecond };
      }
      const lonFirst = applyHemisphere(first.value, first.hemi, 'lon');
      const latSecond = applyHemisphere(second.value, second.hemi, 'lat');
      if (lonFirst != null && latSecond != null && inLonRange(lonFirst) && inLatRange(latSecond)) {
        return { lat: latSecond, lon: lonFirst };
      }
    }
  }

  if (pair.length === 4) {
    const lat = parseHemisphere(`${pair[0]}${pair[1]}`);
    const lon = parseHemisphere(`${pair[2]}${pair[3]}`);
    if (lat && lon) {
      const latValue = applyHemisphere(lat.value, lat.hemi, 'lat');
      const lonValue = applyHemisphere(lon.value, lon.hemi, 'lon');
      if (latValue != null && lonValue != null) return pointFromLatLon(latValue, lonValue);
    }
  }

  return null;
}

export function parseGpsAxis(text: string, axis: 'lat' | 'lon'): number | null {
  const raw = text.trim();
  if (!raw) return null;
  const dms = parseDmsToken(raw, axis);
  if (dms != null) return axis === 'lat' ? (inLatRange(dms) ? dms : null) : inLonRange(dms) ? dms : null;
  const parsed = parseHemisphere(raw.replace(/\s+/g, ''));
  if (!parsed) return null;
  const value = applyHemisphere(parsed.value, parsed.hemi, axis);
  if (value == null) return null;
  return axis === 'lat' ? (inLatRange(value) ? value : null) : inLonRange(value) ? value : null;
}

export function parseGpsFields(latText: string, lonText: string): GpsPoint | null {
  const pasted = parseGpsCoordinate(latText) ?? parseGpsCoordinate(lonText);
  if (pasted && (!latText.trim() || !lonText.trim() || latText.includes(',') || lonText.includes(','))) {
    return pasted;
  }
  const lat = parseGpsAxis(latText, 'lat');
  const lon = parseGpsAxis(lonText, 'lon');
  if (lat == null || lon == null) return pasted;
  return { lat, lon };
}

export function formatGpsPoint(point: GpsPoint): string {
  return `${point.lat.toFixed(8)}, ${point.lon.toFixed(8)}`;
}

export function formatShift(shift: GpsShift): string {
  const east = `${Math.abs(shift.eastM).toFixed(2)} m ${shift.eastM >= 0 ? 'east' : 'west'}`;
  const north = `${Math.abs(shift.northM).toFixed(2)} m ${shift.northM >= 0 ? 'north' : 'south'}`;
  return `${east}, ${north}`;
}
