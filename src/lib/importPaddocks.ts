import shp from 'shpjs';
import { asFeature } from './paddockExclusions';
import { areaHaFromRing, polygonFeatureFromRing, ringFromGeojson } from './boundaryGeometry';
import { parseKmlFields } from './import/kmlBoundaries';
import { flattenIsoxmlFarms, parseIsoxmlTaskData } from './import/isoxmlBoundaries';
import { loadImportFile } from './import/readTaskDataFile';
import { emptyPaddock } from './mapStore';
import type { OrchardBlock } from './mapStoreTypes';

function paddockFromFeature(feature: GeoJSON.Feature, fallbackName: string): OrchardBlock | null {
  const parsed = asFeature(feature);
  if (!parsed) return null;
  const ring = ringFromGeojson(parsed);
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const name =
    (typeof props.name === 'string' && props.name.trim()) ||
    (typeof props.Name === 'string' && props.Name.trim()) ||
    (typeof props.FIELD_NAME === 'string' && props.FIELD_NAME.trim()) ||
    fallbackName;
  return emptyPaddock(name, parsed, ring ? areaHaFromRing(ring) : undefined);
}

function paddocksFromCollection(fc: GeoJSON.FeatureCollection, prefix: string): OrchardBlock[] {
  const out: OrchardBlock[] = [];
  fc.features.forEach((feature, index) => {
    const block = paddockFromFeature(feature, `${prefix} ${index + 1}`);
    if (block) out.push(block);
  });
  return out;
}

export async function paddocksFromFile(file: File): Promise<OrchardBlock[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.kml') || lower.endsWith('.xml') || lower.endsWith('.zip')) {
    try {
      const loaded = await loadImportFile(file);
      if (loaded.kind === 'kml') {
        return parseKmlFields(loaded.text).map((field) =>
          emptyPaddock(field.name, polygonFeatureFromRing(field.boundary), field.areaHa)
        );
      }
      const farms = flattenIsoxmlFarms(parseIsoxmlTaskData(loaded.text));
      const out: OrchardBlock[] = [];
      for (const farm of farms) {
        for (const field of farm.fields) {
          out.push(emptyPaddock(field.name, polygonFeatureFromRing(field.boundary), field.areaHa));
        }
      }
      if (out.length > 0) return out;
    } catch (err) {
      if (!lower.endsWith('.zip')) throw err;
    }
  }

  if (lower.endsWith('.zip') || lower.endsWith('.shp')) {
    const buffer = await file.arrayBuffer();
    const parsed = await shp(buffer);
    const collections = Array.isArray(parsed) ? parsed : [parsed];
    return collections.flatMap((fc, i) => paddocksFromCollection(fc, `Paddock ${i + 1}`));
  }

  const text = await file.text();
  const json = JSON.parse(text) as GeoJSON.GeoJSON;
  if (json.type === 'FeatureCollection') return paddocksFromCollection(json, 'Paddock');
  if (json.type === 'Feature') {
    const block = paddockFromFeature(json, file.name.replace(/\.[^.]+$/, ''));
    return block ? [block] : [];
  }
  const wrapped = asFeature(json);
  if (!wrapped) return [];
  return [emptyPaddock(file.name.replace(/\.[^.]+$/, ''), wrapped)];
}
