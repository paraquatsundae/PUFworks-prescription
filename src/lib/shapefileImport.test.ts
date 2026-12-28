import { unzipSync, zipSync } from 'fflate';
import shpwrite from '@mapbox/shp-write';
import { describe, expect, it } from 'vitest';
import { isDetectionPolygonSet } from './detectionPolygons';
import { paddocksFromFile } from './importPaddocks';
import {
  collectionsForPolygonImport,
  featureCollectionsFromShapefileFiles,
  polygonFeaturesFromCollections,
} from './shapefileImport';
import { clipGeometryToPaddock } from '../../plugins/prescription_map/src/prescriptionMapGeometry';
import { readImportFile } from '../../plugins/prescription_map/src/prescriptionMapImport';

const paddock: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { FIELD_NAME: 'Yards', RATE: 40 },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [121.02, -33.57],
            [121.03, -33.57],
            [121.03, -33.56],
            [121.02, -33.56],
            [121.02, -33.57],
          ],
        ],
      },
    },
  ],
};

async function shapefileZip(name: string, fc: GeoJSON.FeatureCollection): Promise<Uint8Array> {
  const blob = (await shpwrite.zip(fc, {
    folder: 'boundaries',
    filename: `${name}.zip`,
    outputType: 'blob',
    compression: 'STORE',
    types: { polygon: name },
  })) as Blob;
  return new Uint8Array(await blob.arrayBuffer());
}

function fileFromBytes(bytes: Uint8Array, name: string, type = 'application/zip'): File {
  return new File([bytes], name, { type });
}

describe('shapefile import', () => {
  it('reads every layer from a zip that holds more than one shapefile', async () => {
    const first = unzipSync(await shapefileZip('north', paddock));
    const secondFc: GeoJSON.FeatureCollection = {
      ...paddock,
      features: [
        {
          ...paddock.features[0],
          properties: { FIELD_NAME: 'South', RATE: 55 },
        },
      ],
    };
    const second = unzipSync(await shapefileZip('south', secondFc));
    const combined = zipSync({ ...first, ...second });
    const file = fileFromBytes(combined, 'Dec_boundaries.zip');

    const collections = await featureCollectionsFromShapefileFiles([file]);
    expect(collections.length).toBeGreaterThanOrEqual(2);

    const paddocks = await paddocksFromFile(file);
    expect(paddocks.map((p) => p.name).sort()).toEqual(['South', 'Yards']);

    const imported = await readImportFile(file);
    expect(imported.zones).toHaveLength(2);
    expect(imported.zones.map((z) => z.rate).sort()).toEqual([40, 55]);
  });

  it('reads a lone .shp when the companion files are selected with it', async () => {
    const unzipped = unzipSync(await shapefileZip('yards', paddock));
    const files = Object.entries(unzipped)
      .filter(([name]) => /\.(shp|dbf|shx|prj|cpg)$/i.test(name))
      .map(([name, bytes]) => fileFromBytes(bytes, name.split('/').pop() || name, 'application/octet-stream'));
    const paddocks = await paddocksFromFile(files);
    expect(paddocks).toHaveLength(1);
    expect(paddocks[0].name).toBe('Yards');
  });

  it('reads a .shp on its own so the boundary can still be drawn', async () => {
    const unzipped = unzipSync(await shapefileZip('yards', paddock));
    const shpEntry = Object.entries(unzipped).find(([name]) => name.toLowerCase().endsWith('.shp'));
    expect(shpEntry).toBeTruthy();
    const file = fileFromBytes(shpEntry![1], 'yards.shp', 'application/octet-stream');
    const collections = await featureCollectionsFromShapefileFiles([file]);
    expect(polygonFeaturesFromCollections(collections)).toHaveLength(1);
  });

  it('rejects a point shapefile instead of importing nothing', async () => {
    const points: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { YIELD: 2.1 },
          geometry: { type: 'Point', coordinates: [121.02, -33.57] },
        },
      ],
    };
    const blob = (await shpwrite.zip(points, {
      folder: 'doc',
      filename: 'harvest.zip',
      outputType: 'blob',
      compression: 'STORE',
      types: { point: 'harvest' },
    })) as Blob;
    const file = fileFromBytes(new Uint8Array(await blob.arrayBuffer()), 'harvest.zip');
    await expect(paddocksFromFile(file)).rejects.toThrow(/points/i);
  });

  it('keeps tiny detection outlines when clipping with a zero minimum area', () => {
    const paddockPoly: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [121.02, -33.57],
          [121.03, -33.57],
          [121.03, -33.56],
          [121.02, -33.56],
          [121.02, -33.57],
        ],
      ],
    };
    const tiny: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [121.021, -33.569],
          [121.02101, -33.569],
          [121.02101, -33.56899],
          [121.021, -33.56899],
          [121.021, -33.569],
        ],
      ],
    };
    expect(clipGeometryToPaddock(tiny, paddockPoly)).toBeNull();
    expect(clipGeometryToPaddock(tiny, paddockPoly, 0)).not.toBeNull();
  });

  it('treats a dense layer of tiny polygons as detection outlines', async () => {
    const features: GeoJSON.Feature[] = [];
    for (let i = 0; i < 60; i += 1) {
      const x = 121.021 + (i % 10) * 0.00002;
      const y = -33.569 + Math.floor(i / 10) * 0.00002;
      features.push({
        type: 'Feature',
        properties: { obj_uid: `A:${i}`, idx_mean: 0.3 },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [x, y],
              [x + 0.000008, y],
              [x + 0.000008, y + 0.000008],
              [x, y + 0.000008],
              [x, y],
            ],
          ],
        },
      });
    }
    const fc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
    expect(isDetectionPolygonSet(features.map((f) => f.geometry as GeoJSON.Polygon))).toBe(true);

    const blob = (await shpwrite.zip(fc, {
      folder: 'detect',
      filename: 'detections.zip',
      outputType: 'blob',
      compression: 'STORE',
      types: { polygon: 'detections' },
    })) as Blob;
    const file = fileFromBytes(new Uint8Array(await blob.arrayBuffer()), 'detections.zip');
    await expect(paddocksFromFile(file)).rejects.toThrow(/Prescription maps/i);

    const imported = await readImportFile(file);
    expect(imported.zones).toHaveLength(60);
    expect(imported.zones[0].label).toBe('A:0');
  });

  it('keeps detection outline layers and drops a duplicated paddock boundary', () => {
    const tiny = (i: number): GeoJSON.Feature => ({
      type: 'Feature',
      properties: { obj_uid: `A:${i}` },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [121.021 + i * 0.00002, -33.569],
            [121.02101 + i * 0.00002, -33.569],
            [121.02101 + i * 0.00002, -33.56899],
            [121.021 + i * 0.00002, -33.56899],
            [121.021 + i * 0.00002, -33.569],
          ],
        ],
      },
    });
    const detections: GeoJSON.FeatureCollection & { fileName: string } = {
      type: 'FeatureCollection',
      fileName: 'export/A_polygons_utm51s',
      features: Array.from({ length: 60 }, (_, i) => tiny(i)),
    };
    const detectionsWgs: GeoJSON.FeatureCollection & { fileName: string } = {
      ...detections,
      fileName: 'export/A_polygons_wgs84',
    };
    const boundary: GeoJSON.FeatureCollection & { fileName: string } = {
      type: 'FeatureCollection',
      fileName: 'export/boundary_utm51s',
      features: paddock.features,
    };
    const chosen = collectionsForPolygonImport([boundary, detections, detectionsWgs]);
    expect(chosen).toHaveLength(1);
    expect(polygonFeaturesFromCollections([boundary, detections, detectionsWgs])).toHaveLength(60);
  });

  it('reads John Deere Gen4 boundary zip files as paddocks', async () => {
    const gjson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'Airstrip-Boundary (1)', boundarytype: 'Exterior' },
          geometry: paddock.features[0].geometry,
        },
      ],
    };
    const zip = zipSync({
      'Gen4/SpatialFiles/Boundary{test}.gjson': new TextEncoder().encode(JSON.stringify(gjson)),
      'Gen4/SpatialFiles/Flag{test}.gjson': new TextEncoder().encode('{"type":"FeatureCollection","features":[]}'),
    });
    const file = fileFromBytes(zip, 'Gen4.zip');
    const paddocks = await paddocksFromFile(file);
    expect(paddocks).toHaveLength(1);
    expect(paddocks[0].name).toBe('Airstrip');
  });
});
