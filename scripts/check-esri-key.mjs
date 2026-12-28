import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commentedArcgisKeyPresent, missingKeyMessage, probeEsriTile, readArcgisKey } from './esri-key.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const key = readArcgisKey(root);

if (!key) {
  if (commentedArcgisKeyPresent(root)) {
    console.error('VITE_ARCGIS_API_KEY is still commented out in .env. Remove the leading #, then run this check again.');
    process.exit(1);
  }
  console.error(missingKeyMessage());
  process.exit(1);
}

const result = await probeEsriTile(key);
if (!result.ok) {
  console.error(
    `The key is present, but Esri did not return a satellite tile (HTTP ${result.status}, ${result.type || 'no content type'}).`
  );
  console.error(
    'Check that the key has the Basemap styles service privilege and that the referrer list includes https://pufworks.farm.'
  );
  process.exit(1);
}

console.log('ArcGIS key is present and Esri returned a World Imagery tile.');
