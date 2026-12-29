import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { STORE_MAPS, STORE_PADDOCKS, STORE_STATIONS, idbGet, idbGetAll, idbDelete } from '../../../src/lib/localDb';
import { emptyPaddock, useMapStore, type OrchardBlock } from '../../../src/lib/mapStore';
import { emptyStation, type RtkStation } from '../../../src/lib/rtkStation';
import { useRtkStationStore } from '../../../src/lib/rtkStationStore';
import { applyStationAlignment, undoStationAlignment, undoableShift } from './applyStationAlignment';
import { metresBetween, shiftDistanceM, shiftPolygon } from './gpsAlign';
import { boundaryClipper, correctMapContents } from './mapContentCorrection';
import { draftAfterCopy } from './prescriptionMapDraft';
import { emptyPrescriptionMap, listPrescriptionMaps, savePrescriptionMap } from './prescriptionMapFirestore';
import { zoneAreaM2 } from './prescriptionMapGeometry';
import type { PrescriptionMapDoc, PrescriptionZone } from './prescriptionMapTypes';

type Shape = GeoJSON.Polygon | GeoJSON.MultiPolygon;

function rect(w: number, s: number, e: number, n: number): GeoJSON.Polygon {
  return { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
}

const paddock = rect(120.99, -33.59, 121, -33.58);
const other = rect(121.1, -33.59, 121.11, -33.58);
const inner = rect(120.994, -33.586, 120.996, -33.584);
const edge = rect(120.998, -33.586, 121, -33.584);
const sliver = rect(120.9999, -33.589, 121, -33.588);

const zone = (id: string, geojson: Shape, isPaddockBase = false): PrescriptionZone => ({
  id, label: id, groupId: null, rate: 10, value: null, isPaddockBase, geojson,
});

function westOf(geom: Shape) {
  const ring = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0][0];
  return Math.min(...ring.map((c) => c[0]));
}
function eastOf(geom: Shape) {
  const ring = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0][0];
  return Math.max(...ring.map((c) => c[0]));
}
const movedEast = (geom: Shape, from: Shape) =>
  metresBetween({ lon: westOf(from), lat: -33.585 }, { lon: westOf(geom), lat: -33.585 }).eastM;

const paddockGeom = async (id: string) => (await idbGet<OrchardBlock>(STORE_PADDOCKS, id))!.geojson;
const storedMap = async (id: string) => (await listPrescriptionMaps()).find((m) => m.id === id)!;
const storedStation = async (id: string) =>
  (await useRtkStationStore.getState().loadStations()).find((s) => s.id === id)!;

function saveMap(id: string, paddockId: string | null, zones: PrescriptionZone[], extra: Partial<PrescriptionMapDoc> = {}) {
  return savePrescriptionMap(
    'local',
    { ...emptyPrescriptionMap({ id, name: id, paddockId, zones, createdAt: '2026-01-01T00:00:00.000Z' }), ...extra }
  );
}

describe('station alignment', () => {
  let station: RtkStation;

  beforeEach(async () => {
    for (const store of [STORE_MAPS, STORE_PADDOCKS, STORE_STATIONS]) {
      for (const row of await idbGetAll<{ id: string }>(store)) await idbDelete(store, row.id);
    }
    station = emptyStation('Base');
    await useRtkStationStore.getState().saveStation(station);
    await useMapStore.getState().saveBlock({ ...emptyPaddock('A', paddock), id: 'a', rtkStationId: station.id });
    await useMapStore.getState().saveBlock({ ...emptyPaddock('B', other), id: 'b' });
    await saveMap('m1', 'a', [zone('base', paddock, true), zone('in', inner), zone('edge', edge), zone('sliver', sliver)]);
    await saveMap('m2', 'b', [zone('z', other)]);
  });

  it('moves map contents inside a fixed boundary and undoes without loss', async () => {
    await applyStationAlignment({ station, shift: { eastM: 20, northM: 0 } });
    expect(await paddockGeom('a')).toEqual(paddock);
    const moved = await storedMap('m1');
    const byId = (id: string) => moved.zones.find((z) => z.id === id)!.geojson;
    expect(movedEast(byId('in'), inner)).toBeCloseTo(20, 2);
    expect(westOf(byId('base'))).toBe(120.99);
    expect(eastOf(byId('edge'))).toBeCloseTo(121, 9);
    expect(moved.outsideZones?.map((z) => z.id)).toEqual(['sliver']);
    expect((await storedMap('m2')).zones[0].geojson).toEqual(other);

    await saveMap('later', 'a', [zone('z', shiftPolygon(inner, { eastM: 20, northM: 0 }))], {
      createdAt: new Date(Date.now() + 1000).toISOString(),
    });
    await applyStationAlignment({ station, shift: { eastM: 5, northM: 0 } });
    await undoStationAlignment(station.id);
    expect((await storedStation(station.id)).correction).toEqual({ eastM: 20, northM: 0 });
    await undoStationAlignment(station.id);

    expect(undoableShift(await storedStation(station.id))).toBeNull();
    const back = await storedMap('m1');
    expect(back.outsideZones).toBeUndefined();
    for (const [id, original] of [['in', inner], ['edge', edge], ['sliver', sliver]] as const) {
      const restored = back.zones.find((z) => z.id === id)!;
      expect(restored.unclipped).toBeUndefined();
      expect(Math.abs(movedEast(restored.geojson, original))).toBeLessThan(0.001);
      expect(zoneAreaM2(restored.geojson)).toBeCloseTo(zoneAreaM2(original), 0);
    }
    expect(Math.abs(movedEast((await storedMap('later')).zones[0].geojson, inner))).toBeLessThan(0.001);
    expect(await paddockGeom('a')).toEqual(paddock);
    await expect(undoStationAlignment(station.id)).rejects.toThrow(/no correction/);
  });

  it('moves a reference layer that has no paddock assigned', async () => {
    await saveMap('loose', null, [zone('z', edge)], { kind: 'reference' });
    await applyStationAlignment({ station, shift: { eastM: 10, northM: 0 } });
    const moved = (await storedMap('loose')).zones[0].geojson;
    expect(movedEast(moved, edge)).toBeCloseTo(10, 2);
    expect(eastOf(moved)).toBeGreaterThan(121);
  });

  it('puts boundaries back when undoing a correction from an older version', async () => {
    const shift = { eastM: 5, northM: 5 };
    await useRtkStationStore.getState().saveStation({ ...station, correction: shift });
    const block = (await idbGet<OrchardBlock>(STORE_PADDOCKS, 'a'))!;
    await useMapStore.getState().saveBlock({ ...block, geojson: shiftPolygon(paddock, shift) });
    await undoStationAlignment(station.id);
    const [lon, lat] = (await paddockGeom('a')).coordinates[0][0];
    expect(shiftDistanceM(metresBetween({ lon: 120.99, lat: -33.59 }, { lon, lat }))).toBeLessThan(0.001);
    expect((await storedStation(station.id)).correction).toEqual({ eastM: 0, northM: 0 });
  });

  it('refuses a correction beyond the distance limit', async () => {
    await expect(applyStationAlignment({ station, shift: { eastM: 80, northM: 80 } })).rejects.toThrow(/limit/);
    expect((await storedStation(station.id)).correction).toEqual({ eastM: 0, northM: 0 });
  });
});

describe('map content correction', () => {
  it('uses the edited shape when a clipped zone was changed afterwards', () => {
    const doc = emptyPrescriptionMap({ name: 'm', zones: [zone('edge', edge)] });
    const moved = correctMapContents(doc, { eastM: 10, northM: 0 }, boundaryClipper(paddock));
    const edited = { ...moved, zones: [{ ...moved.zones[0], geojson: inner }] };
    const again = correctMapContents(edited, { eastM: 10, northM: 0 }, boundaryClipper(paddock));
    expect(movedEast(again.zones[0].geojson, inner)).toBeCloseTo(10, 2);
  });

  it('keeps zones visible that were already outside the boundary', () => {
    const doc = emptyPrescriptionMap({ name: 'm', zones: [zone('far', other)] });
    const moved = correctMapContents(doc, { eastM: 10, northM: 0 }, boundaryClipper(paddock));
    expect(moved.zones).toHaveLength(1);
    expect(moved.outsideZones).toBeUndefined();
  });

  it('clips zones copied from a reference layer to the boundary', () => {
    const source = emptyPrescriptionMap({
      name: 'r', kind: 'reference', zones: [zone('z', shiftPolygon(edge, { eastM: 10, northM: 0 }))],
    });
    const copy = draftAfterCopy(emptyPrescriptionMap({ name: 'm' }), source, paddock);
    expect(eastOf(copy.zones[0].geojson)).toBeCloseTo(121, 9);
  });
});
