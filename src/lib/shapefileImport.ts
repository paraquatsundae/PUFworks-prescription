/**
 * Read shapefile uploads from a zip, a .shp, or the sidecar files that sit
 * beside it. shpjs returns one FeatureCollection for a single layer and an
 * array of collections when the zip holds several shapefiles.
 */
import shp from 'shpjs';
import { isDetectionPolygonSet } from './detectionPolygons';

const SHAPE_PART = /\.(shp|dbf|shx|prj|cpg)$/i;

export function isShapefilePart(name: string): boolean {
  return SHAPE_PART.test(name);
}

export function isShapefileUpload(files: File[]): boolean {
  return files.some((file) => {
    const lower = file.name.toLowerCase();
    return lower.endsWith('.zip') || isShapefilePart(lower);
  });
}

function basename(path: string): string {
  const norm = path.replace(/\\/g, '/');
  const i = norm.lastIndexOf('/');
  return i >= 0 ? norm.slice(i + 1) : norm;
}

function stem(name: string): string {
  return basename(name).replace(/\.[^.]+$/, '').toLowerCase();
}

function ext(name: string): string {
  const base = basename(name);
  const i = base.lastIndexOf('.');
  return i >= 0 ? base.slice(i + 1).toLowerCase() : '';
}

type NamedCollection = GeoJSON.FeatureCollection & { fileName?: string };

function asCollections(parsed: unknown): NamedCollection[] {
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const out: NamedCollection[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const fc = item as NamedCollection;
    if (fc.type === 'FeatureCollection' && Array.isArray(fc.features)) {
      out.push(fc);
    }
  }
  return out;
}

function layerStem(fc: NamedCollection): string {
  const raw = (fc.fileName || '').replace(/\\/g, '/');
  const base = raw.slice(raw.lastIndexOf('/') + 1).toLowerCase();
  return base.replace(/_utm\d+[ns]?$/i, '').replace(/_wgs84$/i, '');
}

function polygonGeoms(
  fc: GeoJSON.FeatureCollection
): Array<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  const geoms: Array<GeoJSON.Polygon | GeoJSON.MultiPolygon> = [];
  for (const feature of fc.features) {
    const type = feature.geometry?.type;
    if (type === 'Polygon' || type === 'MultiPolygon') geoms.push(feature.geometry);
  }
  return geoms;
}

/** Prefer one CRS copy of each layer, and keep detection outlines ahead of a paddock boundary. */
export function collectionsForPolygonImport(
  collections: GeoJSON.FeatureCollection[]
): GeoJSON.FeatureCollection[] {
  const named = collections as NamedCollection[];
  const byStem = new Map<string, NamedCollection>();
  for (const fc of named) {
    if (polygonGeoms(fc).length === 0) continue;
    const stem = layerStem(fc) || `layer-${byStem.size}`;
    const existing = byStem.get(stem);
    if (!existing) {
      byStem.set(stem, fc);
      continue;
    }
    const preferNew = /wgs84/i.test(fc.fileName || '') && !/wgs84/i.test(existing.fileName || '');
    if (preferNew) byStem.set(stem, fc);
  }
  const unique = [...byStem.values()];
  const detection = unique.filter((fc) => isDetectionPolygonSet(polygonGeoms(fc)));
  if (detection.length > 0) return detection;
  return unique;
}

async function collectionsFromZip(file: File): Promise<GeoJSON.FeatureCollection[]> {
  const parsed = await shp(await file.arrayBuffer());
  return asCollections(parsed);
}

async function collectionsFromParts(files: File[]): Promise<GeoJSON.FeatureCollection[]> {
  const groups = new Map<string, { shp?: File; dbf?: File; prj?: File; cpg?: File }>();
  for (const file of files) {
    const kind = ext(file.name);
    if (kind !== 'shp' && kind !== 'dbf' && kind !== 'prj' && kind !== 'cpg') continue;
    const key = stem(file.name);
    const group = groups.get(key) ?? {};
    group[kind] = file;
    groups.set(key, group);
  }

  const shpFiles = files.filter((file) => ext(file.name) === 'shp');
  if (shpFiles.length === 0) {
    throw new Error('Choose the .shp file together with its .dbf, or zip the shapefile folder.');
  }

  const out: GeoJSON.FeatureCollection[] = [];
  for (const shpFile of shpFiles) {
    const group = groups.get(stem(shpFile.name)) ?? {};
    const payload: { shp: ArrayBuffer; dbf?: ArrayBuffer; prj?: ArrayBuffer; cpg?: ArrayBuffer } = {
      shp: await shpFile.arrayBuffer(),
    };
    if (group.dbf) payload.dbf = await group.dbf.arrayBuffer();
    if (group.prj) payload.prj = await group.prj.arrayBuffer();
    if (group.cpg) payload.cpg = await group.cpg.arrayBuffer();
    out.push(...asCollections(await shp(payload)));
  }
  return out;
}

export async function featureCollectionsFromShapefileFiles(
  files: File[]
): Promise<GeoJSON.FeatureCollection[]> {
  if (files.length === 0) {
    throw new Error('Choose a shapefile zip, or the .shp file and its companions.');
  }

  const zips = files.filter((file) => file.name.toLowerCase().endsWith('.zip'));
  const parts = files.filter((file) => isShapefilePart(file.name));
  const collections: GeoJSON.FeatureCollection[] = [];

  for (const zip of zips) {
    collections.push(...(await collectionsFromZip(zip)));
  }
  if (parts.length > 0) {
    collections.push(...(await collectionsFromParts(parts)));
  }

  if (collections.length === 0) {
    throw new Error('No shapefile layers were found in that upload.');
  }
  return collections;
}

export function polygonFeaturesFromCollections(
  collections: GeoJSON.FeatureCollection[]
): GeoJSON.Feature[] {
  const features: GeoJSON.Feature[] = [];
  let sawPoint = false;
  let sawOther = false;
  for (const fc of collectionsForPolygonImport(collections)) {
    for (const feature of fc.features) {
      const type = feature.geometry?.type;
      if (type === 'Polygon' || type === 'MultiPolygon') {
        features.push(feature);
      } else if (type === 'Point' || type === 'MultiPoint') {
        sawPoint = true;
      } else if (type) {
        sawOther = true;
      }
    }
  }
  if (features.length === 0) {
    for (const fc of collections) {
      for (const feature of fc.features) {
        const type = feature.geometry?.type;
        if (type === 'Point' || type === 'MultiPoint') sawPoint = true;
        else if (type) sawOther = true;
      }
    }
    if (sawPoint) {
      throw new Error('That shapefile contains points, not paddock or zone polygons.');
    }
    if (sawOther) {
      throw new Error('That shapefile has no polygon boundaries to import.');
    }
    throw new Error('No polygons found in that shapefile.');
  }
  return features;
}
