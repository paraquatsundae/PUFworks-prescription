import { describe, expect, it } from 'vitest';
import { esriWorldImageryTileTemplate, esriWorldImageryTileUrl } from './esriBasemap';

describe('esri World Imagery URLs', () => {
  it('uses Esri row/column order and the API key', () => {
    expect(esriWorldImageryTileUrl(12, 3371, 2432, 'test-key')).toBe(
      'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/12/2432/3371?token=test-key'
    );
    expect(esriWorldImageryTileTemplate('a b')).toContain('/tile/{z}/{y}/{x}?token=a%20b');
  });
});
