/**
 * Shared helpers for the Esri World Imagery key.
 * Never print the key itself.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const ESRI_TILE_PROBE =
  'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/12/2432/3371';

export function loadDotEnv(filePath) {
  const values = {};
  if (!existsSync(filePath)) return values;
  for (const raw of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const name = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[name] = value;
  }
  return values;
}

export function readArcgisKey(rootDir) {
  const fileEnv = loadDotEnv(path.join(rootDir, '.env'));
  return String(process.env.VITE_ARCGIS_API_KEY || fileEnv.VITE_ARCGIS_API_KEY || '').trim();
}

export function commentedArcgisKeyPresent(rootDir) {
  const filePath = path.join(rootDir, '.env');
  if (!existsSync(filePath)) return false;
  return readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .some((line) => {
      const stripped = line.trim();
      return stripped.startsWith('#') && /VITE_ARCGIS_API_KEY\s*=\s*\S+/.test(stripped);
    });
}

export function missingKeyMessage() {
  return [
    'No ArcGIS API key found.',
    'An agent cannot create this key. It has to come from your Esri login.',
    '1. Sign in at https://location.arcgis.com',
    '2. Create a public-application API key with the Basemap styles service privilege',
    '3. Leave pay-as-you-go off',
    '4. Paste the key into .env as VITE_ARCGIS_API_KEY=...',
    '5. Run npm run site:check-key, then npm run site:publish',
  ].join('\n');
}

export async function probeEsriTile(key, referer = 'https://pufworks.farm/') {
  const url = `${ESRI_TILE_PROBE}?token=${encodeURIComponent(key)}`;
  const response = await fetch(url, { headers: { Referer: referer } });
  const type = response.headers.get('content-type') || '';
  return {
    ok: response.ok && type.startsWith('image/'),
    status: response.status,
    type,
  };
}
