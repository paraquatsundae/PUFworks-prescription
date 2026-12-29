import type { PrescriptionZone } from './prescriptionMapTypes';
import { newZoneId } from './prescriptionMapTypes';
import { DEFAULT_PRODUCT_UNIT, DEFAULT_RATE_UNIT, productUnitFromRateUnit } from './prescriptionUnits';
import { zoneColorForIndex } from './prescriptionZoneColors';
import { isDetectionPolygonSet } from '../../../src/lib/detectionPolygons';
import {
  collectionsForPolygonImport,
  featureCollectionsFromShapefileFiles,
  isSprayGrid,
  shapefileLayerName,
  isShapefileUpload,
  polygonFeaturesFromCollections,
} from '../../../src/lib/shapefileImport';
import { keepSprayCells } from '../../../src/lib/sprayFlags';
import { geojsonToWgs84 } from '../../../src/lib/wgs84';
import { mergedSprayZone } from './mergePatches';
import { MAX_SHAPES_TO_MERGE, tooManyZones, tooManyZonesMessage } from './zoneLimit';

function geometryFromFeature(
  feature: GeoJSON.Feature
): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  const g = feature.geometry;
  if (!g) return null;
  if (g.type === 'Polygon' || g.type === 'MultiPolygon') return g;
  return null;
}

function propLookup(props: Record<string, unknown>, keys: string[]): unknown {
  const lower = new Map(Object.keys(props).map((key) => [key.toLowerCase(), props[key]]));
  for (const key of keys) {
    if (key in props) return props[key];
    const found = lower.get(key.toLowerCase());
    if (found !== undefined) return found;
  }
  return undefined;
}

function readNumber(props: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const v = propLookup(props, [key]);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function readString(props: Record<string, unknown>, keys: string[], fallback: string): string {
  for (const key of keys) {
    const v = propLookup(props, [key]);
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return fallback;
}

const RATE_KEYS = [
        'L_p_ha',
        'l_p_ha',
        'kg_p_ha',
        'tonnes_p_h',
        'RxRate',
        'RATE',
        'rate',
        'Rate',
        'APPLRATE',
        'VR',
      ];

export function zonesFromFeatureCollection(
  fc: GeoJSON.FeatureCollection,
  prefix = 'Imported'
): PrescriptionZone[] {
  const zones: PrescriptionZone[] = [];
  let i = 0;
  for (const feature of fc.features) {
    const geom = geometryFromFeature(feature);
    if (!geom) continue;
    i += 1;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    zones.push({
      id: newZoneId(),
      label: readString(
        props,
        ['LABEL', 'label', 'NAME', 'name', 'obj_uid', 'OBJ_UID'],
        `${prefix} ${i}`
      ),
      groupId: readString(props, ['GROUP_ID', 'groupId', 'GROUP'], '') || null,
      rate: readNumber(props, RATE_KEYS),
      value: readNumber(props, ['VALUE', 'value', 'YIELD', 'BIOMASS', 'idx_mean', 'area_m2']),
      isPaddockBase: false,
      color: zoneColorForIndex(i - 1),
      geojson: geom,
    });
  }
  return zones;
}

type Shape = GeoJSON.Polygon | GeoJSON.MultiPolygon;

export type ImportedZones = {
  zones: PrescriptionZone[];
  productLabel: string;
  rateUnit: string;
  productUnit: import('./prescriptionUnits').ProductAmountUnit;
};

export type ImportedLayer = ImportedZones & {
  name: string;
  /** Dense outlines or spray cells, saved as their own reference layer. */
  outlines: boolean;
  /** Number of source shapes merged into the single zone. */
  mergedShapes?: number;
  /** Why this layer cannot be imported. */
  problem?: string;
};

export type ImportOptions = {
  /** Place one outline on the paddock, or return null to leave it out. */
  fitOutline?: (shape: Shape) => Shape | null;
};

function productInfo(features: GeoJSON.Feature[]): Omit<ImportedZones, 'zones'> {
  const props = (features[0]?.properties ?? {}) as Record<string, unknown>;
  const rateUnit = readString(props, ['RATEUNIT', 'UNIT'], DEFAULT_RATE_UNIT);
  const productUnitRaw = readString(props, ['PRODUNIT'], '');
  return {
    productLabel: readString(props, ['PRODUCT', 'product'], ''),
    rateUnit,
    productUnit:
      productUnitRaw === 'L' || productUnitRaw === 'kg' || productUnitRaw === 't'
        ? productUnitRaw
        : productUnitFromRateUnit(rateUnit),
  };
}

function buildLayer(
  name: string,
  features: GeoJSON.Feature[],
  outlines: boolean,
  info: Omit<ImportedZones, 'zones'>,
  options: ImportOptions,
  merge = isWeedmapLayer(features)
): ImportedLayer {
  let kept = features;
  if (outlines && options.fitOutline) {
    const fit = options.fitOutline;
    kept = [];
    for (const feature of features) {
      const geometry = fit(feature.geometry as Shape);
      if (geometry) kept.push({ ...feature, geometry });
    }
    if (kept.length === 0) {
      return {
        ...info,
        name,
        outlines,
        zones: [],
        problem: `None of the outlines in "${name}" overlap the selected paddock. Choose the matching paddock, then import again.`,
      };
    }
  }
  // puf-weedmap shapes only say "spray here", so they become one zone.
  if (outlines && kept.length > 0 && merge) {
    if (kept.length > MAX_SHAPES_TO_MERGE) {
      return {
        ...info,
        name,
        outlines,
        zones: [],
        problem: tooManyZonesMessage(name, kept.length, MAX_SHAPES_TO_MERGE),
      };
    }
    const zone = mergedSprayZone(kept.map((feature) => feature.geometry as Shape));
    return { ...info, name, outlines, zones: zone ? [zone] : [], mergedShapes: kept.length };
  }
  if (tooManyZones(kept.length)) {
    return { ...info, name, outlines, zones: [], problem: tooManyZonesMessage(name, kept.length) };
  }
  const zones = zonesFromFeatureCollection({ type: 'FeatureCollection', features: kept });
  return { ...info, name, outlines, zones };
}

const columns = (feature: GeoJSON.Feature | undefined) =>
  new Set(Object.keys(feature?.properties ?? {}).map((key) => key.toLowerCase()));

/** Columns written by the puf-weedmap image processor. */
function isWeedmapLayer(features: GeoJSON.Feature[]): boolean {
  const cols = columns(features[0]);
  return (
    (cols.has('n_plants') && cols.has('area_m2')) ||
    (cols.has('radius_m') && cols.has('n_photos'))
  );
}

function isPhotoFootprints(fc: GeoJSON.FeatureCollection): boolean {
  const cols = columns(fc.features?.find((feature) => feature?.properties));
  return cols.has('filename') && cols.has('flight') && cols.has('alt_agl');
}

const FOOTPRINTS_MESSAGE =
  'That file holds photo footprints, which only show where photos were taken. Import spray_grid, weeds_patches or weeds_circles.';

const isOutlineSet = (features: GeoJSON.Feature[]) =>
  isWeedmapLayer(features) || isDetectionPolygonSet(features.map((feature) => feature.geometry as Shape));

const noSprayCells = (name: string) => `No cells in "${name}" are marked to spray.`;

function geoJsonLayer(text: string, name: string, options: ImportOptions): ImportedLayer {
  const raw = JSON.parse(text) as GeoJSON.GeoJSON;
  if (raw.type === 'FeatureCollection' && isPhotoFootprints(raw)) throw new Error(FOOTPRINTS_MESSAGE);
  const parsed = geojsonToWgs84(
    raw.type === 'FeatureCollection' && Array.isArray(raw.features) ? keepSprayCells(raw) : raw
  );
  let fc: GeoJSON.FeatureCollection;
  if (parsed.type === 'FeatureCollection') {
    fc = parsed;
  } else if (parsed.type === 'Feature') {
    fc = { type: 'FeatureCollection', features: [parsed] };
  } else {
    fc = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: parsed }],
    };
  }
  const features = fc.features.filter((feature) => geometryFromFeature(feature));
  const grid = isSprayGrid(fc);
  if (grid && features.length === 0) throw new Error(noSprayCells(name));
  return buildLayer(name, features, grid || isOutlineSet(features), productInfo([]), options, grid || isWeedmapLayer(features));
}

function shapefileLayers(
  all: GeoJSON.FeatureCollection[],
  name: string,
  options: ImportOptions
): ImportedLayer[] {
  const collections = all.filter((fc) => !isPhotoFootprints(fc));
  if (collections.length === 0) throw new Error(FOOTPRINTS_MESSAGE);
  const chosen = collectionsForPolygonImport(collections).map((fc) => ({
    name: shapefileLayerName(fc),
    grid: isSprayGrid(fc),
    features: fc.features.filter((feature) => geometryFromFeature(feature)),
  }));
  const filled = chosen.filter((layer) => layer.features.length > 0);
  if (filled.length === 0) {
    const grid = chosen.find((layer) => layer.grid);
    if (grid) throw new Error(noSprayCells(grid.name || name));
    polygonFeaturesFromCollections(collections);
  }
  // Several outline layers in one upload describe the same weeds in different ways.
  if (filled.length > 1 && filled.every((layer) => layer.grid || isOutlineSet(layer.features))) {
    return filled.map((layer, i) =>
      buildLayer(
        `${name} - ${layer.name || `layer ${i + 1}`}`,
        layer.features,
        true,
        productInfo(layer.features),
        options,
        layer.grid || isWeedmapLayer(layer.features)
      )
    );
  }
  const features = filled.flatMap((layer) => layer.features);
  return [
    buildLayer(
      name,
      features,
      filled.some((layer) => layer.grid) || isOutlineSet(features),
      productInfo(features),
      options,
      filled.every((layer) => layer.grid || isWeedmapLayer(layer.features))
    ),
  ];
}

export async function readImportLayers(
  files: File | File[],
  options: ImportOptions = {}
): Promise<ImportedLayer[]> {
  const list = Array.isArray(files) ? files : [files];
  const main = list.find((file) => /\.(zip|shp)$/i.test(file.name)) ?? list[0];
  const name = main?.name.replace(/\.[^.]+$/, '') || 'Detection outlines';
  if (list.length === 1) {
    const lower = list[0].name.toLowerCase();
    if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
      return [geoJsonLayer(await list[0].text(), name, options)];
    }
  }
  if (isShapefileUpload(list)) {
    const collections = await featureCollectionsFromShapefileFiles(list, { sprayCellsOnly: true });
    return shapefileLayers(collections, name, options);
  }
  throw new Error('Use .geojson, .json, .shp, or a .zip containing shapefiles.');
}

export async function readImportFile(files: File | File[]): Promise<ImportedZones> {
  const layers = await readImportLayers(files);
  const failed = layers.find((layer) => layer.problem);
  if (failed) throw new Error(failed.problem);
  const { productLabel, rateUnit, productUnit } = layers[0];
  return { zones: layers.flatMap((layer) => layer.zones), productLabel, rateUnit, productUnit };
}
