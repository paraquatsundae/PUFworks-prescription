/**
 * Paddock boundaries come from the machine's RTK and stay fixed. A GPS
 * correction moves only what sits inside them: zones and saved images.
 */
import * as turf from '@turf/turf';
import type { OrchardBlock } from '../../../src/lib/mapStoreTypes';
import { asFeature } from '../../../src/lib/paddockExclusions';
import { shiftIsZero, shiftPolygon, shiftTraceOverlay, type GpsShift } from './gpsAlign';
import { combineZonePatches } from './prescriptionMapGeometry';
import type { PrescriptionMapDoc, PrescriptionZone } from './prescriptionMapTypes';

type Shape = GeoJSON.Polygon | GeoJSON.MultiPolygon;
type Box = [number, number, number, number];
type Edge = [number, number, number, number];

const GRID = 64;

const feature = (geometry: Shape): GeoJSON.Feature<Shape> => ({ type: 'Feature', properties: {}, geometry });

function parts(shape: Shape): GeoJSON.Position[][][] {
  return shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates;
}

function boxOf(rings: GeoJSON.Position[][]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
  }
  return box;
}

const overlaps = (a: Box, b: Box) => !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);

const side = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) =>
  Math.sign((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1));

export type BoundaryClipper = {
  /** Part of the shape inside the boundary. Returns the same object when it is wholly inside. */
  clip: (shape: Shape) => Shape | null;
  contains: (lon: number, lat: number) => boolean;
  overlaps: (shape: Shape) => boolean;
};

export function boundaryClipper(paddockGeo: unknown): BoundaryClipper | null {
  const paddock = asFeature(paddockGeo);
  if (!paddock?.geometry) return null;
  const polygons = parts(paddock.geometry).filter((rings) => rings[0]?.length >= 4);
  if (polygons.length === 0) return null;
  const bounds = boxOf(polygons.map((rings) => rings[0]));
  const cellW = (bounds[2] - bounds[0]) / GRID || 1e-9;
  const cellH = (bounds[3] - bounds[1]) / GRID || 1e-9;
  const col = (x: number) => Math.min(GRID - 1, Math.max(0, Math.floor((x - bounds[0]) / cellW)));
  const row = (y: number) => Math.min(GRID - 1, Math.max(0, Math.floor((y - bounds[1]) / cellH)));

  const cells: Edge[][] = Array.from({ length: GRID * GRID }, () => []);
  const rows: Edge[][] = Array.from({ length: GRID }, () => []);
  for (const rings of polygons) {
    for (const ring of rings) {
      for (let i = 0; i < ring.length - 1; i += 1) {
        const edge: Edge = [ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]];
        const c0 = col(Math.min(edge[0], edge[2]));
        const c1 = col(Math.max(edge[0], edge[2]));
        const r1 = row(Math.max(edge[1], edge[3]));
        for (let r = row(Math.min(edge[1], edge[3])); r <= r1; r += 1) {
          rows[r].push(edge);
          for (let c = c0; c <= c1; c += 1) cells[r * GRID + c].push(edge);
        }
      }
    }
  }

  const contains = (lon: number, lat: number) => {
    if (lon < bounds[0] || lon > bounds[2] || lat < bounds[1] || lat > bounds[3]) return false;
    let inside = false;
    for (const [x1, y1, x2, y2] of rows[row(lat)]) {
      if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
    }
    return inside;
  };

  /** False when no boundary edge crosses the ring and no boundary ring sits inside it. */
  const touchesBoundary = (ring: GeoJSON.Position[], box: Box) => {
    const seen = new Set<Edge>();
    for (let r = row(box[1]); r <= row(box[3]); r += 1) {
      for (let c = col(box[0]); c <= col(box[2]); c += 1) {
        for (const edge of cells[r * GRID + c]) {
          if (seen.has(edge)) continue;
          seen.add(edge);
          const [x1, y1, x2, y2] = edge;
          const ex0 = Math.min(x1, x2);
          const ex1 = Math.max(x1, x2);
          const ey0 = Math.min(y1, y2);
          const ey1 = Math.max(y1, y2);
          if (ex1 < box[0] || ex0 > box[2] || ey1 < box[1] || ey0 > box[3]) continue;
          // An edge end inside the box may belong to a hole enclosed by this ring.
          if (x1 >= box[0] && x1 <= box[2] && y1 >= box[1] && y1 <= box[3]) return true;
          for (let i = 0; i < ring.length - 1; i += 1) {
            const [ax, ay] = ring[i];
            const [bx, by] = ring[i + 1];
            if (Math.max(ax, bx) < ex0 || Math.min(ax, bx) > ex1) continue;
            if (Math.max(ay, by) < ey0 || Math.min(ay, by) > ey1) continue;
            const s1 = side(x1, y1, x2, y2, ax, ay);
            const s2 = side(x1, y1, x2, y2, bx, by);
            const s3 = side(ax, ay, bx, by, x1, y1);
            const s4 = side(ax, ay, bx, by, x2, y2);
            if (s1 * s2 <= 0 && s3 * s4 <= 0) return true;
          }
        }
      }
    }
    return false;
  };

  const clip = (shape: Shape): Shape | null => {
    let changed = false;
    const kept: GeoJSON.Polygon[] = [];
    for (const rings of parts(shape)) {
      if (!rings[0]?.length) continue;
      const part: GeoJSON.Polygon = { type: 'Polygon', coordinates: rings };
      const box = boxOf([rings[0]]);
      if (!overlaps(box, bounds)) {
        changed = true;
        continue;
      }
      const firstInside = contains(rings[0][0][0], rings[0][0][1]);
      if (!touchesBoundary(rings[0], box)) {
        if (firstInside) kept.push(part);
        else changed = true;
        continue;
      }
      try {
        const hit = turf.intersect(turf.featureCollection([feature(part), paddock]));
        if (!hit) {
          changed = true;
          continue;
        }
        const before = turf.area(feature(part));
        const after = turf.area(hit);
        if (after >= before * (1 - 1e-6) - 1e-4) {
          kept.push(part);
          continue;
        }
        changed = true;
        for (const coordinates of parts(hit.geometry)) kept.push({ type: 'Polygon', coordinates });
      } catch {
        // An invalid outline cannot be cut. Keep it only when it mostly sits inside.
        const inside = rings[0].filter(([x, y]) => contains(x, y)).length;
        if (inside * 2 >= rings[0].length) kept.push(part);
        else changed = true;
      }
    }
    return changed ? combineZonePatches(kept) : shape;
  };

  return {
    clip,
    contains,
    overlaps: (shape) => parts(shape).some((rings) => rings[0]?.length && overlaps(boxOf([rings[0]]), bounds)),
  };
}

function shapeKey(shape: Shape): string {
  const text = JSON.stringify(shape.coordinates);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

function wholeShape(zone: PrescriptionZone): Shape {
  return zone.unclipped && zone.unclipped.clippedKey === shapeKey(zone.geojson)
    ? zone.unclipped.geojson
    : zone.geojson;
}

function withoutUnclipped(zone: PrescriptionZone): PrescriptionZone {
  if (!zone.unclipped) return zone;
  const { unclipped: _dropped, ...rest } = zone;
  return rest;
}

/** Cut zones to the boundary and remember what was cut off. */
export function clipZonesKeepingWhole(
  zones: PrescriptionZone[],
  clipper: BoundaryClipper
): { zones: PrescriptionZone[]; outside: PrescriptionZone[] } {
  const kept: PrescriptionZone[] = [];
  const outside: PrescriptionZone[] = [];
  for (const zone of zones) {
    if (zone.isPaddockBase) {
      kept.push(zone);
      continue;
    }
    const whole = wholeShape(zone);
    const plain = { ...withoutUnclipped(zone), geojson: whole };
    const clipped = clipper.clip(whole);
    if (!clipped) outside.push(plain);
    else if (clipped === whole) kept.push(plain);
    else kept.push({ ...plain, geojson: clipped, unclipped: { geojson: whole, clippedKey: shapeKey(clipped) } });
  }
  return { zones: kept, outside };
}

/**
 * Move a map's zones and image. The paddock base zone stays on the fixed boundary;
 * opening and exporting the map rebuild it around the moved zones.
 */
export function correctMapContents(
  map: PrescriptionMapDoc,
  shift: GpsShift,
  clipper: BoundaryClipper | null
): PrescriptionMapDoc {
  if (shiftIsZero(shift)) return map;
  const move = (zone: PrescriptionZone): PrescriptionZone =>
    zone.isPaddockBase
      ? zone
      : { ...withoutUnclipped(zone), geojson: shiftPolygon(wholeShape(zone), shift) };
  const { outsideZones: previous = [], ...rest } = map;
  const next: PrescriptionMapDoc = {
    ...rest,
    zones: [...map.zones, ...previous].map(move),
    traceOverlay: map.traceOverlay ? shiftTraceOverlay(map.traceOverlay, shift) : map.traceOverlay,
  };
  if (map.kind !== 'prescription' || !clipper) return next;

  // Zones that already lay wholly outside the boundary before this move are left visible.
  const zones: PrescriptionZone[] = [];
  const outside: PrescriptionZone[] = [];
  for (const zone of [...map.zones, ...previous]) {
    const fitted = clipZonesKeepingWhole([move(zone)], clipper);
    if (fitted.outside.length > 0 && !previous.includes(zone) && !zone.unclipped && !clipper.clip(zone.geojson)) {
      zones.push(fitted.outside[0]);
      continue;
    }
    zones.push(...fitted.zones);
    outside.push(...fitted.outside);
  }
  next.zones = zones;
  if (outside.length > 0) next.outsideZones = outside;
  return next;
}

/** The paddock a map belongs to. A map with none assigned uses the paddock under its contents. */
export function paddockForMap(
  map: PrescriptionMapDoc,
  blocks: OrchardBlock[],
  clipperFor: (block: OrchardBlock) => BoundaryClipper | null
): OrchardBlock | null {
  if (map.paddockId) return blocks.find((block) => block.id === map.paddockId) ?? null;
  const sample = map.zones.find((zone) => !zone.isPaddockBase)?.geojson;
  const first = sample ? parts(sample)[0]?.[0]?.[0] : undefined;
  for (const block of blocks) {
    const clipper = clipperFor(block);
    if (!clipper) continue;
    if (map.traceOverlay && clipper.contains(map.traceOverlay.lon, map.traceOverlay.lat)) return block;
    if (first && clipper.contains(first[0], first[1])) return block;
  }
  if (!sample) return null;
  return (
    blocks.find((block) => {
      const clipper = clipperFor(block);
      return Boolean(clipper?.overlaps(sample) && clipper.clip(sample));
    }) ?? null
  );
}

export function clipperCache(): (block: OrchardBlock) => BoundaryClipper | null {
  const cache = new Map<string, BoundaryClipper | null>();
  return (block) => {
    if (!cache.has(block.id)) cache.set(block.id, boundaryClipper(block.geojson));
    return cache.get(block.id) ?? null;
  };
}
