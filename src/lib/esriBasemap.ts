/**
 * Esri World Imagery for the live satellite map.
 *
 * The browser requests tiles directly, so a static host such as pufworks.farm
 * does not need the local Landgate proxy. An ArcGIS Location Platform API key
 * with the basemaps privilege is required. Leave pay-as-you-go off so the
 * monthly free tile allowance stops the map instead of raising a bill.
 *
 * Esri tile URLs are {z}/{y}/{x}. Leaflet fills those placeholders in any order.
 */

export const ESRI_WORLD_IMAGERY_ATTRIBUTION =
  'Powered by <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> · Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community';

export function esriApiKey(): string {
  return String(import.meta.env.VITE_ARCGIS_API_KEY || '').trim();
}

export function esriWorldImageryTileUrl(
  z: number,
  x: number,
  y: number,
  key = esriApiKey()
): string {
  const token = key.trim();
  return `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?token=${encodeURIComponent(token)}`;
}

export function esriWorldImageryTileTemplate(key = esriApiKey()): string {
  return `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(key.trim())}`;
}
