import * as turf from '@turf/turf';
import { asFeature } from '../../../src/lib/paddockExclusions';
import { boundaryClipper } from './mapContentCorrection';
import { dissolvePatches, partsToShape } from './mergePatches';
import {
  clipGeometryToPaddock,
  combineZonePatches,
  paddockWithCutouts,
  unionZoneGeometry,
} from './prescriptionMapGeometry';
import type { PrescriptionMapDoc, PrescriptionZone } from './prescriptionMapTypes';
import { zoneColorForIndex } from './prescriptionZoneColors';

function toFeature(
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon
): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  return { type: 'Feature', properties: {}, geometry: geom };
}

function polygonParts(
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon
): GeoJSON.Polygon[] {
  if (geom.type === 'Polygon') return [geom];
  return geom.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }));
}

function areaM2(geom: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  try {
    return turf.area(toFeature(geom));
  } catch {
    return 0;
  }
}

function bufferMetres(
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon,
  distanceM: number
): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  try {
    const buffered = turf.buffer(toFeature(geom), distanceM, { units: 'metres', steps: 4 });
    if (!buffered?.geometry) return null;
    if (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon') {
      return null;
    }
    return buffered.geometry;
  } catch {
    return null;
  }
}

function bboxesOverlap(
  a: GeoJSON.Polygon | GeoJSON.MultiPolygon,
  b: GeoJSON.Polygon | GeoJSON.MultiPolygon
): boolean {
  try {
    const [aMinX, aMinY, aMaxX, aMaxY] = turf.bbox(toFeature(a));
    const [bMinX, bMinY, bMaxX, bMaxY] = turf.bbox(toFeature(b));
    return !(aMaxX < bMinX || aMinX > bMaxX || aMaxY < bMinY || aMinY > bMaxY);
  } catch {
    return true;
  }
}

/** Grow one outline until it covers at least `minAreaM2`, then clip to the paddock. */
export function expandGeometryToMinArea(
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon,
  minAreaM2: number,
  paddockGeo: unknown
): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  if (!(minAreaM2 > 0)) return geom;
  const all = polygonParts(geom);
  const clipper = paddockGeo && all.length > 80 ? boundaryClipper(paddockGeo) : null;
  const expanded = all.flatMap((part) => {
    let next: GeoJSON.Polygon | GeoJSON.MultiPolygon = part;
    for (let step = 0; step < 6; step += 1) {
      const area = areaM2(next);
      if (area >= minAreaM2 * 0.95) break;
      const radius = Math.sqrt(Math.max(area, 1e-6) / Math.PI);
      const target = Math.sqrt(minAreaM2 / Math.PI);
      const buffered = bufferMetres(next, Math.max(0.05, target - radius));
      if (!buffered) break;
      next = buffered;
    }
    const clipped = clipper
      ? clipper.clip(next)
      : paddockGeo
        ? clipGeometryToPaddock(next, paddockGeo, 0)
        : next;
    return clipped ? polygonParts(clipped) : [];
  });
  return clipper ? partsToShape(dissolvePatches(expanded)) : dissolveParts(expanded);
}

function dissolveParts(
  parts: GeoJSON.Polygon[]
): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];

  const boxes = parts.map((part) => {
    try {
      return turf.bbox(toFeature(part));
    } catch {
      return [0, 0, 0, 0] as [number, number, number, number];
    }
  });
  const spans = boxes
    .map((box) => Math.max(box[2] - box[0], box[3] - box[1]))
    .sort((a, b) => a - b);
  const cell = Math.max(spans[Math.floor(spans.length / 2)] ?? 0.00002, 1e-6);
  const grid = new Map<string, number[]>();
  boxes.forEach((box, index) => {
    const x0 = Math.floor(box[0] / cell);
    const x1 = Math.floor(box[2] / cell);
    const y0 = Math.floor(box[1] / cell);
    const y1 = Math.floor(box[3] / cell);
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const key = `${x}:${y}`;
        const list = grid.get(key) ?? [];
        list.push(index);
        grid.set(key, list);
      }
    }
  });

  const parent = parts.map((_, index) => index);
  const find = (index: number): number => {
    let current = index;
    while (parent[current] !== current) current = parent[current];
    return current;
  };
  const seen = new Set<string>();
  for (const members of grid.values()) {
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        const left = Math.min(members[i], members[j]);
        const right = Math.max(members[i], members[j]);
        const pair = `${left}:${right}`;
        if (seen.has(pair)) continue;
        seen.add(pair);
        if (!bboxesOverlap(parts[left], parts[right])) continue;
        try {
          const hit = turf.intersect(
            turf.featureCollection([toFeature(parts[left]), toFeature(parts[right])])
          );
          if (!hit) continue;
        } catch {
          continue;
        }
        const a = find(left);
        const b = find(right);
        if (a !== b) parent[b] = a;
      }
    }
  }

  const clusters = new Map<number, GeoJSON.Polygon[]>();
  parts.forEach((part, index) => {
    const root = find(index);
    const list = clusters.get(root) ?? [];
    list.push(part);
    clusters.set(root, list);
  });

  const dissolved: Array<GeoJSON.Polygon | GeoJSON.MultiPolygon> = [];
  for (const cluster of clusters.values()) {
    if (cluster.length === 1) {
      dissolved.push(cluster[0]);
      continue;
    }
    if (cluster.length > 40) {
      const combined = combineZonePatches(cluster);
      if (combined) dissolved.push(combined);
      continue;
    }
    dissolved.push(unionZoneGeometry(cluster) ?? combineZonePatches(cluster) ?? cluster[0]);
  }
  return combineZonePatches(dissolved);
}

export function resolvedBlanketRate(map: PrescriptionMapDoc): number | null {
  if (map.blanketRate !== undefined) {
    return typeof map.blanketRate === 'number' && Number.isFinite(map.blanketRate)
      ? map.blanketRate
      : null;
  }
  const base = map.zones.find((zone) => zone.isPaddockBase);
  return typeof base?.rate === 'number' && Number.isFinite(base.rate) ? base.rate : null;
}

export function resolvedMinZoneAreaM2(map: PrescriptionMapDoc): number | null {
  return typeof map.minZoneAreaM2 === 'number' && map.minZoneAreaM2 > 0 ? map.minZoneAreaM2 : null;
}

/** Spray shapes for the map: expanded patches, plus a paddock blanket when a base rate is set. */
export function zonesForSpray(
  map: PrescriptionMapDoc,
  paddockGeo: unknown,
  opts?: { cutBlanket?: boolean }
): PrescriptionZone[] {
  const minArea = resolvedMinZoneAreaM2(map);
  const spots = map.zones
    .filter((zone) => !zone.isPaddockBase)
    .map((zone) => {
      if (!minArea) return zone;
      const geojson = expandGeometryToMinArea(zone.geojson, minArea, paddockGeo);
      return geojson ? { ...zone, geojson } : zone;
    });

  const resolvedSpots = cutOverlapsAmongSprayZones(spots);

  const blanket = resolvedBlanketRate(map);
  const includeBase =
    typeof blanket === 'number' ||
    (map.spot !== true && map.blanketRate !== null && map.zones.some((zone) => zone.isPaddockBase));

  if (!includeBase || !paddockGeo) return resolvedSpots;

  const remain =
    opts?.cutBlanket === false
      ? asFeature(paddockGeo)?.geometry ?? null
      : paddockWithCutouts(
          paddockGeo,
          resolvedSpots.map((zone) => zone.geojson)
        );
  if (!remain) return resolvedSpots;

  const existing = map.zones.find((zone) => zone.isPaddockBase);
  const base: PrescriptionZone = {
    id: existing?.id ?? `${map.id}_blanket`,
    label: 'Paddock',
    groupId: null,
    rate: typeof blanket === 'number' ? blanket : (existing?.rate ?? null),
    value: null,
    isPaddockBase: true,
    color: existing?.color ?? zoneColorForIndex(0),
    geojson: remain,
  };
  return [base, ...resolvedSpots];
}

function cutOverlapsAmongSprayZones(spots: PrescriptionZone[]): PrescriptionZone[] {
  if (spots.length < 2 || spots.length > 80) return spots;
  const kept: PrescriptionZone[] = [];
  const placed: Array<GeoJSON.Polygon | GeoJSON.MultiPolygon> = [];
  for (let i = spots.length - 1; i >= 0; i -= 1) {
    let geom: GeoJSON.Polygon | GeoJSON.MultiPolygon | null = spots[i].geojson;
    for (const other of placed) {
      if (!geom) break;
      try {
        const next = turf.difference(
          turf.featureCollection([toFeature(geom), toFeature(other)])
        );
        geom =
          next?.geometry && (next.geometry.type === 'Polygon' || next.geometry.type === 'MultiPolygon')
            ? next.geometry
            : geom;
      } catch {
        /* keep current geom */
      }
    }
    if (!geom || areaM2(geom) <= 0) continue;
    kept.unshift({ ...spots[i], geojson: geom });
    placed.push(geom);
  }
  return kept;
}
