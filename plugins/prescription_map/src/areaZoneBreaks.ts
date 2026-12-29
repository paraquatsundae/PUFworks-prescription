import * as turf from '@turf/turf';
import { combineZonePatches, renumberZones } from './prescriptionMapGeometry';
import type { PrescriptionZone } from './prescriptionMapTypes';
import { newZoneId } from './prescriptionMapTypes';
import { zoneColorForIndex } from './prescriptionZoneColors';

export function zoneAreaM2(geojson: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  try {
    return turf.area({ type: 'Feature', properties: {}, geometry: geojson });
  } catch {
    return 0;
  }
}

export function percentileAreaBreaks(areas: number[], zoneCount: number): number[] {
  const count = Math.max(2, Math.min(8, Math.round(zoneCount)));
  const sorted = areas.filter((area) => Number.isFinite(area) && area > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const breaks: number[] = [];
  for (let i = 1; i < count; i += 1) {
    const index = Math.min(sorted.length - 1, Math.round((i / count) * (sorted.length - 1)));
    const value = sorted[index];
    const prev = breaks[breaks.length - 1];
    breaks.push(prev != null && value <= prev ? prev + 0.001 : value);
  }
  return breaks;
}

export function areaBandIndex(areaM2: number, breaks: number[]): number {
  for (let i = 0; i < breaks.length; i += 1) {
    if (areaM2 < breaks[i]) return i;
  }
  return breaks.length;
}

export function zonesAfterAreaBreaks(
  zones: PrescriptionZone[],
  breaks: number[],
  selectedIds?: ReadonlySet<string>
): PrescriptionZone[] {
  const chosenIds = new Set(
    zones
      .filter((zone) => {
        if (zone.isPaddockBase) return false;
        if (!selectedIds || selectedIds.size === 0) return true;
        return selectedIds.has(zone.id);
      })
      .map((zone) => zone.id)
  );
  const chosen = zones.filter((zone) => chosenIds.has(zone.id));
  if (chosen.length === 0) return zones;

  const bands: PrescriptionZone[][] = Array.from({ length: breaks.length + 1 }, () => []);
  const only = chosen.length === 1 ? chosen[0] : null;
  for (const zone of chosen) {
    for (const patch of zonePatches(zone)) {
      bands[areaBandIndex(patchAreaM2(patch), breaks)].push({ ...zone, geojson: patch });
    }
  }

  const grouped: PrescriptionZone[] = [];
  bands.forEach((band, index) => {
    if (band.length === 0) return;
    const geojson = combineZonePatches(band.map((zone) => zone.geojson));
    if (!geojson) return;
    grouped.push({
      id: newZoneId(),
      label: `Zone ${grouped.length + 1}`,
      groupId: null,
      rate: only?.rate ?? null,
      value: only?.value ?? null,
      isPaddockBase: false,
      color: zoneColorForIndex(index),
      geojson,
    });
  });

  const keep = zones.filter((zone) => zone.isPaddockBase || !chosenIds.has(zone.id));
  return renumberZones([...keep, ...grouped]);
}

const areaCache = new WeakMap<object, number>();

/** The separate patches inside a zone. */
export function zonePatches(zone: PrescriptionZone): GeoJSON.Polygon[] {
  if (zone.geojson.type === 'Polygon') return [zone.geojson];
  return zone.geojson.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }));
}

export function patchAreaM2(patch: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  let area = areaCache.get(patch.coordinates);
  if (area === undefined) {
    area = zoneAreaM2(patch);
    areaCache.set(patch.coordinates, area);
  }
  return area;
}

/** Drop every patch smaller than `minAreaM2`. Zones left empty are removed. */
export function zonesWithoutSmallPatches(
  zones: PrescriptionZone[],
  minAreaM2: number,
  selectedIds?: ReadonlySet<string>
): PrescriptionZone[] {
  return zones.flatMap((zone) => {
    if (zone.isPaddockBase || (selectedIds && selectedIds.size > 0 && !selectedIds.has(zone.id))) return [zone];
    const patches = zonePatches(zone);
    const kept = patches.filter((patch) => patchAreaM2(patch) >= minAreaM2);
    if (kept.length === patches.length) return [zone];
    const geojson = combineZonePatches(kept);
    if (!geojson) return [];
    const { unclipped: _dropped, ...rest } = zone;
    return [{ ...rest, geojson }];
  });
}
