import L from '../../../src/lib/leaflet-setup';
import { partCount } from './mergePatches';
import type { PrescriptionZone } from './prescriptionMapTypes';

export const DENSE_ZONE_COUNT = 40;

export function isDenseZones(zones: PrescriptionZone[]): boolean {
  let count = 0;
  for (const zone of zones) {
    count += partCount(zone.geojson);
    if (count > DENSE_ZONE_COUNT) return true;
  }
  return false;
}

type Style = { color: string; weight: number; fillColor: string; fillOpacity: number };

/**
 * Draw many zones as one canvas shape per style. The renderer belongs to the
 * zones themselves, because a map's own renderer is fixed when it mounts.
 */
export function addDenseZones(
  map: L.Map,
  zones: PrescriptionZone[],
  styleFor: (zone: PrescriptionZone) => Style,
  pane = 'overlayPane'
): () => void {
  const renderer = L.canvas({ pane });
  const batches = new Map<string, { style: Style; coordinates: GeoJSON.Position[][][] }>();
  for (const zone of zones) {
    const style = styleFor(zone);
    const key = `${style.color}|${style.weight}|${style.fillColor}|${style.fillOpacity}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { style, coordinates: [] };
      batches.set(key, batch);
    }
    if (zone.geojson.type === 'Polygon') batch.coordinates.push(zone.geojson.coordinates);
    else for (const part of zone.geojson.coordinates) batch.coordinates.push(part);
  }
  const group = L.featureGroup().addTo(map);
  // Selected zones carry a heavier stroke and go on top.
  const ordered = [...batches.values()].sort((a, b) => a.style.weight - b.style.weight);
  for (const { style, coordinates } of ordered) {
    L.geoJSON({ type: 'MultiPolygon', coordinates } as GeoJSON.MultiPolygon, {
      pane,
      interactive: false,
      style: { ...style, renderer } as L.PathOptions,
    }).addTo(group);
  }
  return () => {
    map.removeLayer(group);
    map.removeLayer(renderer);
  };
}
