import * as turf from '@turf/turf';
import { asFeature } from './paddockExclusions';
import { polygonFeatureFromRing } from './boundaryGeometry';
import { parseKmlFields } from './import/kmlBoundaries';
import { flattenIsoxmlFarms, parseIsoxmlTaskData } from './import/isoxmlBoundaries';
import { loadImportFile } from './import/readTaskDataFile';
import { emptyPaddock } from './mapStore';
import type { OrchardBlock } from './mapStoreTypes';
import { isDetectionPolygonSet } from './detectionPolygons';
import { paddocksFromGen4Upload } from './gen4Boundaries';
import {
  featureCollectionsFromShapefileFiles,
  isShapefileUpload,
  polygonFeaturesFromCollections,
} from './shapefileImport';
import { geojsonToWgs84 } from './wgs84';

function areaHaFromFeature(feature: GeoJSON.Feature): number | undefined {
  try {
    return Number((turf.area(feature) / 10000).toFixed(2));
  } catch {
    return undefined;
  }
}

function paddockFromFeature(feature: GeoJSON.Feature, fallbackName: string): OrchardBlock | null {
  const parsed = asFeature(feature);
  if (!parsed) return null;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const name =
    (typeof props.name === 'string' && props.name.trim()) ||
    (typeof props.Name === 'string' && props.Name.trim()) ||
    (typeof props.FIELD_NAME === 'string' && props.FIELD_NAME.trim()) ||
    fallbackName;
  return emptyPaddock(name, parsed, areaHaFromFeature(parsed));
}

function paddocksFromCollection(fc: GeoJSON.FeatureCollection, prefix: string): OrchardBlock[] {
  const out: OrchardBlock[] = [];
  fc.features.forEach((feature, index) => {
    const block = paddockFromFeature(feature, `${prefix} ${index + 1}`);
    if (block) out.push(block);
  });
  return out;
}

function asFileList(files: File | File[]): File[] {
  return Array.isArray(files) ? files : [files];
}

async function paddocksFromKmlOrIsoxml(file: File): Promise<OrchardBlock[] | null> {
  const lower = file.name.toLowerCase();
  if (!(lower.endsWith('.kml') || lower.endsWith('.xml') || lower.endsWith('.zip'))) {
    return null;
  }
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
    return out.length > 0 ? out : null;
  } catch (err) {
    if (!lower.endsWith('.zip')) throw err;
    return null;
  }
}

export async function paddocksFromFile(files: File | File[]): Promise<OrchardBlock[]> {
  const list = asFileList(files).filter(Boolean);
  if (list.length === 0) return [];

  if (list.length === 1) {
    const fromText = await paddocksFromKmlOrIsoxml(list[0]);
    if (fromText && fromText.length > 0) return fromText;
  }

  const fromGen4 = await paddocksFromGen4Upload(list);
  if (fromGen4 && fromGen4.length > 0) return fromGen4;

  if (isShapefileUpload(list)) {
    const collections = await featureCollectionsFromShapefileFiles(list);
    const polygons = polygonFeaturesFromCollections(collections);
    const geoms = polygons
      .map((feature) => feature.geometry)
      .filter(
        (geom): geom is GeoJSON.Polygon | GeoJSON.MultiPolygon =>
          geom?.type === 'Polygon' || geom?.type === 'MultiPolygon'
      );
    if (isDetectionPolygonSet(geoms)) {
      throw new Error(
        'Import this outline shapefile on Prescription maps with the matching paddock selected so the shapes can draw over the paddock.'
      );
    }
    return polygons
      .map((feature, index) => paddockFromFeature(feature, `Paddock ${index + 1}`))
      .filter((block): block is OrchardBlock => Boolean(block));
  }

  if (list.length !== 1) {
    throw new Error('Import one boundary file, or the shapefile parts that belong together.');
  }

  const text = await list[0].text();
  const json = geojsonToWgs84(JSON.parse(text) as GeoJSON.GeoJSON);
  if (json.type === 'FeatureCollection') return paddocksFromCollection(json, 'Paddock');
  if (json.type === 'Feature') {
    const block = paddockFromFeature(json, list[0].name.replace(/\.[^.]+$/, ''));
    return block ? [block] : [];
  }
  const wrapped = asFeature(json);
  if (!wrapped) return [];
  return [emptyPaddock(list[0].name.replace(/\.[^.]+$/, ''), wrapped, areaHaFromFeature(wrapped))];
}
