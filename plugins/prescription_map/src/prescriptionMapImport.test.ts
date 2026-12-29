import 'fake-indexeddb/auto';
import { unzipSync, zipSync } from 'fflate';
import shpwrite from '@mapbox/shp-write';
import { describe, expect, it } from 'vitest';
import { STORE_MAPS, idbGet, idbPut } from '../../../src/lib/localDb';
import { keepSprayRecords } from '../../../src/lib/sprayFlags';
import {
  deletePrescriptionMap,
  emptyPrescriptionMap,
  listOversizedMaps,
  listPrescriptionMaps,
  savePrescriptionMap,
  savePrescriptionMaps,
} from './prescriptionMapFirestore';
import { zonesAfterAreaBreaks, zonesWithoutSmallPatches } from './areaZoneBreaks';
import { readImportFile, readImportLayers } from './prescriptionMapImport';
import { zoneAreaM2 } from './prescriptionMapGeometry';
import { MAX_ZONES_PER_MAP } from './zoneLimit';

function cell(i: number, properties: Record<string, unknown>): GeoJSON.Feature {
  const x = 121 + (i % 100) * 0.00002;
  const y = -33.5 + Math.floor(i / 100) * 0.00002;
  const d = 0.00001;
  return {
    type: 'Feature',
    properties,
    geometry: { type: 'Polygon', coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] },
  };
}

const collection = (n: number, props: (i: number) => Record<string, unknown>): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: Array.from({ length: n }, (_, i) => cell(i, props(i))),
});

async function parts(name: string, fc: GeoJSON.FeatureCollection) {
  const blob = (await shpwrite.zip(fc, {
    outputType: 'blob',
    compression: 'STORE',
    types: { polygon: name },
  })) as Blob;
  return unzipSync(new Uint8Array(await blob.arrayBuffer()));
}

const zipFile = (entries: Record<string, Uint8Array>) => new File([zipSync(entries)], 'SEC.zip');
const geoJsonFile = (fc: GeoJSON.FeatureCollection) => new File([JSON.stringify(fc)], 'grid.geojson');
const grid = (n: number) => collection(n, (i) => ({ col: i, spray: i % 10 === 0 ? 1 : 0 }));

describe('spray grid import', () => {
  it('drops off cells before parsing and keeps each remaining shape with its row', async () => {
    const entries = Object.entries(await parts('spray_grid', grid(200)));
    const shp = entries.find(([n]) => n.endsWith('.shp'))![1];
    const dbf = entries.find(([n]) => n.endsWith('.dbf'))![1];
    expect(keepSprayRecords(shp, dbf)).toMatchObject({ cells: 200, kept: 20 });

    const [layer] = await readImportLayers(zipFile(Object.fromEntries(entries)));
    expect(layer).toMatchObject({ name: 'SEC', outlines: true, mergedShapes: 20 });
    expect(layer.zones).toHaveLength(1);
    const ring = (layer.zones[0].geojson as GeoJSON.MultiPolygon).coordinates[1][0];
    expect(Math.min(...ring.map((c) => c[0]))).toBeCloseTo(121.0002, 6);

    const loose = entries.map(([n, b]) => new File([b], n.split('/').pop()!));
    expect((await readImportFile(loose)).zones).toHaveLength(1);
  });

  it('filters GeoJSON grids and leaves a spray column of rates alone', async () => {
    expect((await readImportFile(geoJsonFile(grid(30)))).zones).toHaveLength(1);
    const rates = collection(4, (i) => ({ spray: i * 20 }));
    expect((await readImportFile(geoJsonFile(rates))).zones).toHaveLength(4);
  });

  it('explains a grid with nothing to spray', async () => {
    const empty = collection(20, () => ({ spray: 0 }));
    await expect(readImportLayers(zipFile(await parts('spray_grid', empty)))).rejects.toThrow(/marked to spray/);
    await expect(readImportLayers(geoJsonFile(empty))).rejects.toThrow(/marked to spray/);
  });

  it('imports each outline layer in a zip on its own', async () => {
    const file = zipFile({
      ...(await parts('spray_grid', grid(100))),
      ...(await parts('weeds_patches', collection(60, (i) => ({ id: i, n_plants: 1, area_m2: 1 })))),
    });
    const layers = await readImportLayers(file);
    expect(layers.map((l) => [l.name, l.zones.length, l.mergedShapes])).toEqual([
      ['SEC - spray_grid', 1, 10],
      ['SEC - weeds_patches', 1, 60],
    ]);
    const footprints = collection(3, () => ({ filename: 'a.jpg', flight: 'f', alt_agl: 30 }));
    await expect(readImportLayers(zipFile(await parts('photo_footprints', footprints)))).rejects.toThrow(/photo footprints/);
  });

  it('joins touching spray cells and keeps their area', async () => {
    const cells = collection(3, () => ({ spray: 1 }));
    cells.features[1] = cell(0, { spray: 1 });
    const ring = (cells.features[1].geometry as GeoJSON.Polygon).coordinates[0];
    for (const c of ring) c[0] += 0.00001;
    const [layer] = await readImportLayers(geoJsonFile(cells));
    const zone = layer.zones[0];
    const one = zoneAreaM2(cells.features[0].geometry as GeoJSON.Polygon);
    expect((zone.geojson as GeoJSON.MultiPolygon).coordinates).toHaveLength(2);
    expect(zoneAreaM2(zone.geojson)).toBeCloseTo(3 * one, 3);
    expect(zonesWithoutSmallPatches([zone], 3 * one)).toEqual([]);
    expect(zoneAreaM2(zonesWithoutSmallPatches([zone], 1.5 * one)[0].geojson)).toBeCloseTo(2 * one, 3);
    const split = zonesAfterAreaBreaks([zone], [1.5 * one]);
    expect(split.map((z) => Math.round(zoneAreaM2(z.geojson) / one))).toEqual([1, 2]);
  });
});

describe('zone limit', () => {
  const huge = collection(MAX_ZONES_PER_MAP + 1, () => ({}));

  it('refuses a layer over the limit, counting only shapes on the paddock', async () => {
    await expect(readImportFile(geoJsonFile(huge))).rejects.toThrow(/25,001 shapes/);
    let seen = 0;
    const [layer] = await readImportLayers(geoJsonFile(huge), {
      fitOutline: (shape) => ((seen += 1) <= 5 ? shape : null),
    });
    expect(layer.zones).toHaveLength(5);
  });

  it('sets aside an oversized stored map and keeps the others usable', async () => {
    const [one] = (await readImportFile(geoJsonFile(collection(1, () => ({}))))).zones;
    const big = emptyPrescriptionMap({ name: 'Big', kind: 'reference', zones: Array(MAX_ZONES_PER_MAP + 1).fill(one) });
    await expect(savePrescriptionMap('f', big)).rejects.toThrow(/shapes/);
    await idbPut(STORE_MAPS, big);
    await savePrescriptionMaps([
      emptyPrescriptionMap({ name: 'First', zones: [one] }),
      emptyPrescriptionMap({ name: 'Second', zones: [one] }),
    ]);
    expect((await listPrescriptionMaps()).map((m) => m.name)).toEqual(['First', 'Second']);
    expect(await listOversizedMaps()).toEqual([{ id: big.id, name: 'Big', zoneCount: MAX_ZONES_PER_MAP + 1 }]);
    await deletePrescriptionMap('f', big.id);
    expect(await idbGet(STORE_MAPS, big.id)).toBeUndefined();
    expect(await listOversizedMaps()).toEqual([]);
  });
});
