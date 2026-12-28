/**
 * Local satellite tile proxy. Same Landgate SLIP export path as PUF-AM:
 * the client never talks to the provider, and a downloaded pack stays offline.
 */
import type { Express, Request, Response } from 'express';

const WEB_MERCATOR_HALF = 20_037_508.342_789_244;
const UPSTREAM_TEMPLATE =
  process.env.TILE_UPSTREAM_URL ||
  'https://services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Locate/MapServer/export';
const USER_AGENT = 'PUF-Prescription/0.1 (+https://am.pufworks.farm)';
const MAX_ZOOM = 19;
const MAX_UPSTREAM_CONCURRENCY = 3;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 20_000;
const CANONICAL_INT = /^(0|[1-9][0-9]*)$/;

function tileToWebMercatorBbox(z: number, x: number, y: number) {
  const tileSpan = (2 * WEB_MERCATOR_HALF) / 2 ** z;
  const minX = -WEB_MERCATOR_HALF + x * tileSpan;
  const maxY = WEB_MERCATOR_HALF - y * tileSpan;
  return { minX, minY: maxY - tileSpan, maxX: minX + tileSpan, maxY };
}

function parseTileCoords(zRaw: string, xRaw: string, yRaw: string) {
  const z = Number(zRaw);
  const x = Number(xRaw);
  const y = Number(yRaw);
  for (const raw of [zRaw, xRaw, yRaw]) {
    if (!CANONICAL_INT.test(raw)) return null;
  }
  if (!Number.isInteger(z) || z < 0 || z > MAX_ZOOM) return null;
  const span = 2 ** z;
  if (!Number.isInteger(x) || x < 0 || x >= span) return null;
  if (!Number.isInteger(y) || y < 0 || y >= span) return null;
  return { z, x, y };
}

function upstreamTileUrl(z: number, x: number, y: number): string {
  const { minX, minY, maxX, maxY } = tileToWebMercatorBbox(z, x, y);
  const params = new URLSearchParams({
    bbox: `${minX},${minY},${maxX},${maxY}`,
    bboxSR: '3857',
    imageSR: '3857',
    size: '256,256',
    format: 'jpg',
    transparent: 'false',
    f: 'image',
  });
  return `${UPSTREAM_TEMPLATE}?${params.toString()}`;
}

type CachedTile = { body: Buffer; contentType: string };
const tileCache = new Map<string, CachedTile>();
let tileCacheBytes = 0;
const inFlight = new Map<string, Promise<CachedTile>>();
let activeUpstream = 0;
const upstreamQueue: Array<() => void> = [];

function cacheGet(key: string): CachedTile | undefined {
  const hit = tileCache.get(key);
  if (!hit) return undefined;
  tileCache.delete(key);
  tileCache.set(key, hit);
  return hit;
}

function cachePut(key: string, tile: CachedTile): void {
  if (tile.body.length > MAX_CACHE_BYTES) return;
  const existing = tileCache.get(key);
  if (existing) {
    tileCache.delete(key);
    tileCacheBytes -= existing.body.length;
  }
  tileCache.set(key, tile);
  tileCacheBytes += tile.body.length;
  while (tileCacheBytes > MAX_CACHE_BYTES) {
    const oldest = tileCache.keys().next();
    if (oldest.done) break;
    const evicted = tileCache.get(oldest.value);
    tileCache.delete(oldest.value);
    tileCacheBytes -= evicted?.body.length ?? 0;
  }
}

async function acquireUpstreamSlot(): Promise<() => void> {
  if (activeUpstream < MAX_UPSTREAM_CONCURRENCY) {
    activeUpstream += 1;
  } else {
    await new Promise<void>((resolve) => upstreamQueue.push(resolve));
    activeUpstream += 1;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeUpstream -= 1;
    upstreamQueue.shift()?.();
  };
}

async function fetchTile(z: number, x: number, y: number): Promise<CachedTile> {
  const release = await acquireUpstreamSlot();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(upstreamTileUrl(z, x, y), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'image/jpeg,image/*' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Imagery upstream answered ${response.status}`);
    const contentType = response.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) throw new Error('Imagery upstream did not return an image');
    return { body: Buffer.from(await response.arrayBuffer()), contentType };
  } finally {
    clearTimeout(timeout);
    release();
  }
}

export function registerTileProxyRoutes(app: Express): void {
  app.get('/api/tiles/:z/:x/:y', async (req: Request, res: Response) => {
    const parsed = parseTileCoords(String(req.params.z), String(req.params.x), String(req.params.y));
    if (!parsed) return res.status(400).json({ error: 'Invalid tile coordinates' });
    const { z, x, y } = parsed;
    const key = `${z}/${x}/${y}`;
    const cached = cacheGet(key);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      return res.send(cached.body);
    }
    try {
      let pending = inFlight.get(key);
      if (!pending) {
        pending = fetchTile(z, x, y).finally(() => inFlight.delete(key));
        inFlight.set(key, pending);
      }
      const tile = await pending;
      cachePut(key, tile);
      res.setHeader('Content-Type', tile.contentType);
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      return res.send(tile.body);
    } catch (error: unknown) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      return res.status(aborted ? 504 : 502).json({
        error: aborted ? 'Imagery upstream timed out' : error instanceof Error ? error.message : 'Imagery fetch failed',
      });
    }
  });
}
