import { unzipSync } from 'fflate';
import { asFeature } from './paddockExclusions';
import { emptyPaddock } from './mapStore';
import type { OrchardBlock } from './mapStoreTypes';
import * as turf from '@turf/turf';

function basename(path: string): string {
  const norm = path.replace(/\\/g, '/');
  const i = norm.lastIndexOf('/');
  return i >= 0 ? norm.slice(i + 1) : norm;
}

function isBoundaryGjson(name: string): boolean {
  return /^Boundary.*\.gjson$/i.test(basename(name));
}

function areaHaFromFeature(feature: GeoJSON.Feature): number | undefined {
  try {
    return Number((turf.area(feature) / 10000).toFixed(2));
  } catch {
    return undefined;
  }
}

function fieldName(raw: string): string {
  return raw.replace(/-Boundary(?:\s*\(\d+\))?$/i, '').trim() || raw;
}

function paddockFromGeoJson(parsed: GeoJSON.GeoJSON, fallback: string): OrchardBlock | null {
  const features: GeoJSON.Feature[] = [];
  if (parsed.type === 'FeatureCollection') features.push(...parsed.features);
  else if (parsed.type === 'Feature') features.push(parsed);
  else {
    const wrapped = asFeature(parsed);
    if (wrapped) features.push(wrapped);
  }

  for (const feature of features) {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    if (typeof props.boundarytype === 'string' && props.boundarytype.toLowerCase() !== 'exterior') {
      continue;
    }
    const geom = asFeature(feature);
    if (!geom) continue;
    const rawName =
      (typeof props.name === 'string' && props.name.trim()) ||
      (typeof props.Name === 'string' && props.Name.trim()) ||
      fallback;
    return emptyPaddock(fieldName(rawName), geom, areaHaFromFeature(geom));
  }
  return null;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

async function paddocksFromGjsonText(text: string, fallback: string): Promise<OrchardBlock[]> {
  const parsed = JSON.parse(text) as GeoJSON.GeoJSON;
  const block = paddockFromGeoJson(parsed, fallback);
  return block ? [block] : [];
}

export async function paddocksFromGen4Upload(files: File[]): Promise<OrchardBlock[] | null> {
  const gjsonFiles = files.filter((file) => file.name.toLowerCase().endsWith('.gjson'));
  if (gjsonFiles.length > 0) {
    const out: OrchardBlock[] = [];
    for (const file of gjsonFiles) {
      if (!isBoundaryGjson(file.name) && gjsonFiles.length > 1) continue;
      out.push(
        ...(await paddocksFromGjsonText(await file.text(), file.name.replace(/\.gjson$/i, '')))
      );
    }
    return out.length > 0 ? out : null;
  }

  if (files.length !== 1 || !files[0].name.toLowerCase().endsWith('.zip')) return null;

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(new Uint8Array(await files[0].arrayBuffer()));
  } catch {
    return null;
  }

  const entries = Object.keys(unzipped).filter((path) => isBoundaryGjson(path));
  if (entries.length === 0) return null;

  const out: OrchardBlock[] = [];
  for (const path of entries) {
    const fallback = basename(path).replace(/\.gjson$/i, '');
    out.push(...(await paddocksFromGjsonText(decodeUtf8(unzipped[path]), fallback)));
  }
  return out.length > 0 ? out : null;
}
