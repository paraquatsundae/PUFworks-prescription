import { lonLatOnPlacement, type TracePlacement } from './tracePlacement';
import type { TraceImageBounds } from './traceTiff';

export type Rgb = { r: number; g: number; b: number };

function closeEnough(r: number, g: number, b: number, target: Rgb, tolerance: number): boolean {
  const dr = r - target.r;
  const dg = g - target.g;
  const db = b - target.b;
  return dr * dr + dg * dg + db * db <= tolerance * tolerance;
}

function cross(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function convexHull(points: [number, number][]): [number, number][] {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (sorted.length <= 2) return sorted;
  const lower: [number, number][] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: [number, number][] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const point = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function polygonsToGeometry(
  polygons: GeoJSON.Polygon[]
): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  if (polygons.length === 0) return null;
  if (polygons.length === 1) return polygons[0];
  return { type: 'MultiPolygon', coordinates: polygons.map((polygon) => polygon.coordinates) };
}

type PixelCorner = { x: number; y: number };

function collectRegions(args: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  matches: (r: number, g: number, b: number) => boolean;
  minPixels: number;
}): number[][] {
  const { data, width, height, matches, minPixels } = args;
  const seen = new Uint8Array(width * height);
  const regions: number[][] = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const start = y * width + x;
      if (seen[start]) continue;
      const i = start * 4;
      if (data[i + 3] < 16 || !matches(data[i], data[i + 1], data[i + 2])) {
        seen[start] = 1;
        continue;
      }
      const stack = [start];
      const cells: number[] = [];
      seen[start] = 1;
      while (stack.length > 0) {
        const index = stack.pop() as number;
        const cx = index % width;
        const cy = (index - cx) / width;
        cells.push(index);
        const neighbours = [index - 1, index + 1, index - width, index + width];
        for (const next of neighbours) {
          if (next < 0 || next >= width * height || seen[next]) continue;
          const nx = next % width;
          const ny = (next - nx) / width;
          if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
          const p = next * 4;
          seen[next] = 1;
          if (data[p + 3] >= 16 && matches(data[p], data[p + 1], data[p + 2])) stack.push(next);
        }
      }
      if (cells.length >= minPixels) regions.push(cells);
    }
  }

  regions.sort((a, b) => b.length - a.length);
  return regions;
}

function cornerKey(x: number, y: number): string {
  return `${x},${y}`;
}

function dropColinear(ring: PixelCorner[]): PixelCorner[] {
  if (ring.length < 4) return ring;
  const closed =
    ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y;
  const points = closed ? ring.slice(0, -1) : ring.slice();
  const kept: PixelCorner[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const prev = points[(i - 1 + points.length) % points.length];
    const cur = points[i];
    const next = points[(i + 1) % points.length];
    const dx1 = cur.x - prev.x;
    const dy1 = cur.y - prev.y;
    const dx2 = next.x - cur.x;
    const dy2 = next.y - cur.y;
    if (dx1 * dy2 !== dy1 * dx2) kept.push(cur);
  }
  if (kept.length < 3) return ring;
  kept.push(kept[0]);
  return kept;
}

function ringArea(ring: PixelCorner[]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    area += ring[i].x * ring[i + 1].y - ring[i + 1].x * ring[i].y;
  }
  return area / 2;
}

/** Outer ring first, then holes. Pixel-accurate so neighbouring hue bands share edges. */
function outlineRings(cells: number[], width: number, height: number): PixelCorner[][] {
  const inside = new Uint8Array(width * height);
  for (const index of cells) inside[index] = 1;
  const has = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && inside[y * width + x] === 1;

  type Edge = { x1: number; y1: number; x2: number; y2: number; used: boolean };
  const edges: Edge[] = [];
  const outgoing = new Map<string, number[]>();
  const addEdge = (x1: number, y1: number, x2: number, y2: number) => {
    const index = edges.length;
    edges.push({ x1, y1, x2, y2, used: false });
    const key = cornerKey(x1, y1);
    const list = outgoing.get(key);
    if (list) list.push(index);
    else outgoing.set(key, [index]);
  };

  for (const index of cells) {
    const x = index % width;
    const y = (index - x) / width;
    if (!has(x, y - 1)) addEdge(x, y, x + 1, y);
    if (!has(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
    if (!has(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
    if (!has(x - 1, y)) addEdge(x, y + 1, x, y);
  }

  const nextEdge = (fromX: number, fromY: number, dx: number, dy: number): number | null => {
    const candidates = outgoing.get(cornerKey(fromX, fromY)) ?? [];
    const turns: Array<[number, number]> = [
      [-dy, dx],
      [dx, dy],
      [dy, -dx],
      [-dx, -dy],
    ];
    for (const [tx, ty] of turns) {
      for (const edgeIndex of candidates) {
        const edge = edges[edgeIndex];
        if (edge.used) continue;
        if (edge.x2 - edge.x1 === tx && edge.y2 - edge.y1 === ty) return edgeIndex;
      }
    }
    return null;
  };

  const rings: PixelCorner[][] = [];
  for (let start = 0; start < edges.length; start += 1) {
    if (edges[start].used) continue;
    const ring: PixelCorner[] = [{ x: edges[start].x1, y: edges[start].y1 }];
    let edgeIndex: number | null = start;
    let guard = 0;
    while (edgeIndex != null && guard < edges.length + 2) {
      guard += 1;
      const edge = edges[edgeIndex];
      edge.used = true;
      ring.push({ x: edge.x2, y: edge.y2 });
      if (edge.x2 === edges[start].x1 && edge.y2 === edges[start].y1) break;
      edgeIndex = nextEdge(edge.x2, edge.y2, edge.x2 - edge.x1, edge.y2 - edge.y1);
    }
    const simplified = dropColinear(ring);
    if (simplified.length >= 4) rings.push(simplified);
  }

  rings.sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
  return rings;
}

function componentPolygons(args: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  bounds: TraceImageBounds;
  placement?: TracePlacement | null;
  matches: (r: number, g: number, b: number) => boolean;
  minPixels: number;
  maxRegions: number;
  outline?: boolean;
}): GeoJSON.Polygon[] {
  const { data, width, height, bounds, placement, matches, minPixels, maxRegions, outline } = args;
  const locatePixel = (x: number, y: number): [number, number] =>
    placement
      ? lonLatOnPlacement(x, y, width, height, placement)
      : pixelToLonLat(x, y, width, height, bounds);
  const locateCorner = (x: number, y: number): [number, number] =>
    placement
      ? lonLatOnPlacement(x - 0.5, y - 0.5, width, height, placement)
      : pixelCornerToLonLat(x, y, width, height, bounds);
  const regions = collectRegions({ data, width, height, matches, minPixels });
  const polygons: GeoJSON.Polygon[] = [];
  for (const cells of regions.slice(0, maxRegions)) {
    if (outline) {
      const rings = outlineRings(cells, width, height);
      if (rings.length === 0) continue;
      const coordinates = rings.map((ring, ringIndex) => {
        const projected = ring.map((point) => locateCorner(point.x, point.y));
        let area = 0;
        for (let i = 0; i < projected.length - 1; i += 1) {
          area += projected[i][0] * projected[i + 1][1] - projected[i + 1][0] * projected[i][1];
        }
        const wantPositive = ringIndex === 0;
        if ((area > 0) !== wantPositive) projected.reverse();
        return projected;
      });
      polygons.push({ type: 'Polygon', coordinates });
      continue;
    }
    const points = cells.map((index) => {
      const x = index % width;
      return [x, (index - x) / width] as [number, number];
    });
    const hull = convexHull(points);
    if (hull.length < 3) continue;
    const ring = hull.map(([x, y]) => locatePixel(x, y));
    ring.push(ring[0]);
    polygons.push({ type: 'Polygon', coordinates: [ring] });
  }
  return polygons;
}

function pixelToLonLat(
  x: number,
  y: number,
  width: number,
  height: number,
  bounds: TraceImageBounds
): [number, number] {
  const [[south, west], [north, east]] = bounds;
  const lon = west + ((x + 0.5) / width) * (east - west);
  const lat = north - ((y + 0.5) / height) * (north - south);
  return [lon, lat];
}

function pixelCornerToLonLat(
  x: number,
  y: number,
  width: number,
  height: number,
  bounds: TraceImageBounds
): [number, number] {
  const [[south, west], [north, east]] = bounds;
  const lon = west + (x / width) * (east - west);
  const lat = north - (y / height) * (north - south);
  return [lon, lat];
}

const HUE_MAX = 120;

/** Hue on the red-to-green ramp. Grey and blue are ignored. Deep red counts as red. */
export function redGreenHue(r: number, g: number, b: number): number | null {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (max < 18 || delta / max < 0.18) return null;
  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  if (hue >= 330) return 0;
  // Leaf green often sits past 120. Keep it with the green end of the slider.
  if (hue > 165) return null;
  if (hue > HUE_MAX) return HUE_MAX;
  return hue;
}

/** Interior breaks, evenly spaced from red (0) to green (120). */
export function evenHueBreaks(zoneCount: number): number[] {
  const count = Math.max(2, Math.min(8, Math.round(zoneCount)));
  const step = HUE_MAX / count;
  return Array.from({ length: count - 1 }, (_, i) => Math.round(step * (i + 1)));
}

/** Connected regions of one colour, as polygons on the image bounds. */
export function polygonsForColor(args: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  color: Rgb;
  tolerance: number;
  bounds: TraceImageBounds;
  placement?: TracePlacement | null;
  minPixels?: number;
  maxRegions?: number;
}): GeoJSON.Polygon[] {
  return componentPolygons({
    data: args.data,
    width: args.width,
    height: args.height,
    bounds: args.bounds,
    placement: args.placement,
    minPixels: args.minPixels ?? 12,
    maxRegions: args.maxRegions ?? 40,
    matches: (r, g, b) => closeEnough(r, g, b, args.color, args.tolerance),
  });
}

/** Every matching patch as one zone geometry. */
export function geometryForColor(args: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  color: Rgb;
  tolerance: number;
  bounds: TraceImageBounds;
  placement?: TracePlacement | null;
  minPixels?: number;
}): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  return polygonsToGeometry(polygonsForColor({ ...args, maxRegions: 200 }));
}

/** Opaque mask pixels as one zone geometry. */
export function geometryForMask(args: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  bounds: TraceImageBounds;
  placement?: TracePlacement | null;
  minPixels?: number;
}): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  return polygonsToGeometry(
    componentPolygons({
      data: args.data,
      width: args.width,
      height: args.height,
      bounds: args.bounds,
      placement: args.placement,
      minPixels: args.minPixels ?? 1,
      maxRegions: Number.POSITIVE_INFINITY,
      outline: true,
      matches: (r, g, b) => r + g + b > 0,
    })
  );
}

export type HueBandGeometry = {
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  hue: number;
};

/** One geometry per hue band between red and green. */
export function geometriesForHueBands(args: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  bounds: TraceImageBounds;
  placement?: TracePlacement | null;
  breaks: number[];
  minPixels?: number;
}): HueBandGeometry[] {
  const edges = [0, ...args.breaks, HUE_MAX];
  const bands: HueBandGeometry[] = [];
  for (let i = 0; i < edges.length - 1; i += 1) {
    const start = edges[i];
    const end = edges[i + 1];
    const last = i === edges.length - 2;
    const polygons = componentPolygons({
      data: args.data,
      width: args.width,
      height: args.height,
      bounds: args.bounds,
      placement: args.placement,
      minPixels: args.minPixels ?? 1,
      maxRegions: Number.POSITIVE_INFINITY,
      outline: true,
      matches: (r, g, b) => {
        const hue = redGreenHue(r, g, b);
        if (hue == null) return false;
        return last ? hue >= start && hue <= end : hue >= start && hue < end;
      },
    });
    const geom = polygonsToGeometry(polygons);
    if (!geom) continue;
    bands.push({ geom, hue: (start + end) / 2 });
  }
  return bands;
}

export function parseHexColor(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const n = Number.parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
