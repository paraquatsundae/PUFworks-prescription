import * as turf from '@turf/turf';
import { newZoneId, type PrescriptionZone } from './prescriptionMapTypes';
import { zoneColorForIndex } from './prescriptionZoneColors';

type Shape = GeoJSON.Polygon | GeoJSON.MultiPolygon;
type Rings = GeoJSON.Position[][];

export function shapeParts(shape: Shape): Rings[] {
  return shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates;
}

export function partCount(shape: Shape): number {
  return shape.type === 'Polygon' ? 1 : shape.coordinates.length;
}

function unionParts(parts: Rings[]): Rings[] {
  if (parts.length < 2) return parts;
  try {
    // Two MultiPolygon halves keep the argument list short for very large groups.
    const half = Math.ceil(parts.length / 2);
    const side = (coordinates: Rings[]): GeoJSON.Feature<GeoJSON.MultiPolygon> => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'MultiPolygon', coordinates },
    });
    const joined = turf.union(turf.featureCollection([side(parts.slice(0, half)), side(parts.slice(half))]));
    return joined ? shapeParts(joined.geometry) : parts;
  } catch {
    if (parts.length <= 2) return parts;
    const half = Math.ceil(parts.length / 2);
    return [...unionParts(parts.slice(0, half)), ...unionParts(parts.slice(half))];
  }
}

/** Join shapes that touch or overlap into single patches. Shapes standing alone pass through. */
export function dissolvePatches(shapes: Shape[]): Rings[] {
  const parts = shapes.flatMap(shapeParts).filter((rings) => rings[0]?.length >= 4);
  if (parts.length < 2) return parts;
  const boxes = parts.map((rings) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of rings[0]) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  });
  const spans = boxes.map((b) => Math.max(b[2] - b[0], b[3] - b[1])).sort((a, b) => a - b);
  const cell = Math.max(spans[spans.length >> 1], 1e-7);

  const parent = parts.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const link = (i: number, j: number) => {
    const a = boxes[i];
    const b = boxes[j];
    if (a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]) return;
    const ra = find(i);
    const rb = find(j);
    if (ra !== rb) parent[rb] = ra;
  };

  const grid = new Map<string, number[]>();
  const large: number[] = [];
  boxes.forEach((b, i) => {
    const c0 = Math.floor(b[0] / cell), c1 = Math.floor(b[2] / cell);
    const r0 = Math.floor(b[1] / cell), r1 = Math.floor(b[3] / cell);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > 256) {
      large.push(i);
      return;
    }
    for (let c = c0; c <= c1; c += 1) {
      for (let r = r0; r <= r1; r += 1) {
        const key = `${c}:${r}`;
        const list = grid.get(key);
        if (!list) {
          grid.set(key, [i]);
          continue;
        }
        for (const j of list) link(j, i);
        list.push(i);
      }
    }
  });
  for (const i of large) for (let j = 0; j < parts.length; j += 1) if (i !== j) link(i, j);

  const groups = new Map<number, Rings[]>();
  parts.forEach((rings, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(rings);
    else groups.set(root, [rings]);
  });
  const out: Rings[] = [];
  for (const group of groups.values()) for (const rings of unionParts(group)) out.push(rings);
  return out;
}

export function partsToShape(parts: Rings[]): Shape | null {
  if (parts.length === 0) return null;
  if (parts.length === 1) return { type: 'Polygon', coordinates: parts[0] };
  return { type: 'MultiPolygon', coordinates: parts };
}

/** One zone covering every area to spray. */
export function mergedSprayZone(shapes: Shape[]): PrescriptionZone | null {
  const geojson = partsToShape(dissolvePatches(shapes));
  if (!geojson) return null;
  return {
    id: newZoneId(),
    label: 'Spray',
    groupId: null,
    rate: null,
    value: null,
    isPaddockBase: false,
    color: zoneColorForIndex(0),
    geojson,
  };
}

