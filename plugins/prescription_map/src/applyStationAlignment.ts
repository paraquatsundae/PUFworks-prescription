import { STORE_MAPS, STORE_PADDOCKS, STORE_STATIONS, idbGetAll, idbPutAll } from '../../../src/lib/localDb';
import { useMapStore, type OrchardBlock } from '../../../src/lib/mapStore';
import {
  mapsOnStation,
  nextStationCorrection,
  paddocksOnStation,
  stationHasCorrection,
  type RtkStation,
  type StationAlignment,
} from '../../../src/lib/rtkStation';
import { useRtkStationStore } from '../../../src/lib/rtkStationStore';
import {
  ZERO_SHIFT,
  invertShift,
  shiftBlock,
  shiftIsZero,
  shiftMapDoc,
  shiftTooLarge,
  shiftTooLargeMessage,
  type GpsShift,
} from './gpsAlign';
import { clipperCache, correctMapContents, paddockForMap } from './mapContentCorrection';
import { listPrescriptionMaps, notifyMaps } from './prescriptionMapFirestore';
import { sanitizePrescriptionMapForFirestore } from './prescriptionMapSanitize';
import type { PrescriptionMapDoc } from './prescriptionMapTypes';

async function readStation(id: string): Promise<RtkStation> {
  const stations = await useRtkStationStore.getState().loadStations();
  const station = stations.find((item) => item.id === id);
  if (!station) throw new Error('That RTK station no longer exists.');
  return station;
}

async function writeAll(blocks: OrchardBlock[], maps: PrescriptionMapDoc[], station: RtkStation) {
  const updatedAt = new Date().toISOString();
  await idbPutAll({
    [STORE_PADDOCKS]: blocks.map((block) => ({ ...block, updatedAt })),
    [STORE_MAPS]: maps.map((map) => sanitizePrescriptionMapForFirestore({ ...map, updatedAt })),
    [STORE_STATIONS]: [{ ...station, updatedAt }],
  });
  await useMapStore.getState().loadData();
  await useRtkStationStore.getState().loadStations();
  await notifyMaps();
}

/** Maps whose contents sit on the given paddocks, each paired with its paddock. */
function mapsWithin(maps: PrescriptionMapDoc[], allBlocks: OrchardBlock[], paddockIds: Set<string>) {
  const clipperFor = clipperCache();
  const found = maps.flatMap((map) => {
    const block = paddockForMap(map, allBlocks, clipperFor);
    return block && paddockIds.has(block.id) ? [{ map, block }] : [];
  });
  return { found, clipperFor };
}

function moveContents(
  maps: PrescriptionMapDoc[],
  allBlocks: OrchardBlock[],
  shift: GpsShift
): PrescriptionMapDoc[] {
  const clipperFor = clipperCache();
  return maps.map((map) => {
    const block = paddockForMap(map, allBlocks, clipperFor);
    return correctMapContents(map, shift, block ? clipperFor(block) : null);
  });
}

/** Shift map contents on this station. Paddock boundaries stay where they are. */
export async function applyStationAlignment(args: {
  station: RtkStation;
  shift: GpsShift;
}): Promise<void> {
  if (shiftIsZero(args.shift)) {
    throw new Error('GPS alignment needs a non-zero shift.');
  }
  if (shiftTooLarge(args.shift)) {
    throw new Error(shiftTooLargeMessage(args.shift));
  }
  const station = await readStation(args.station.id);
  const allBlocks = await idbGetAll<OrchardBlock>(STORE_PADDOCKS);
  const blocks = paddocksOnStation(allBlocks, station.id);
  if (blocks.length === 0) {
    throw new Error('Assign at least one paddock to this RTK station before applying the correction.');
  }
  const paddockIds = new Set(blocks.map((block) => block.id));
  const { found, clipperFor } = mapsWithin(await listPrescriptionMaps(), allBlocks, paddockIds);
  const next = nextStationCorrection(station, args.shift);
  const entry: StationAlignment = {
    shift: args.shift,
    appliedAt: next.lastAlignedAt ?? next.updatedAt,
    previousCorrection: station.correction ?? ZERO_SHIFT,
    previousAlignedAt: station.lastAlignedAt,
    paddockIds: [...paddockIds],
    mapIds: found.map(({ map }) => map.id),
    contentsOnly: true,
  };
  await writeAll(
    [],
    found.map(({ map, block }) => correctMapContents(map, args.shift, clipperFor(block))),
    { ...next, history: [...(station.history ?? []), entry] }
  );
}

/** The correction that Undo would take back, or null when there is none. */
export function undoableShift(station: RtkStation | null | undefined): GpsShift | null {
  if (!station) return null;
  const last = station.history?.[station.history.length - 1];
  if (last) return last.shift;
  // Corrections saved before history was kept can only be reversed as a whole.
  return stationHasCorrection(station) ? station.correction : null;
}

/** True when the correction Undo would reverse was made by an older build that moved boundaries. */
export function undoMovesBoundaries(station: RtkStation | null | undefined): boolean {
  if (!station || !undoableShift(station)) return false;
  return !station.history?.[station.history.length - 1]?.contentsOnly;
}

/**
 * Move map contents back by the last applied correction. Reversing the shift keeps
 * any edits made since. Maps created on those paddocks afterwards move back too,
 * because they were built or imported in the corrected position.
 */
export async function undoStationAlignment(stationId: string): Promise<GpsShift> {
  const station = await readStation(stationId);
  const applied = undoableShift(station);
  if (!applied) throw new Error('There is no correction to undo on this RTK station.');

  const allBlocks = await idbGetAll<OrchardBlock>(STORE_PADDOCKS);
  const allMaps = await listPrescriptionMaps();
  const history = station.history ?? [];
  const last = history[history.length - 1];
  const reverse = invertShift(applied);

  if (!last) {
    const blocks = paddocksOnStation(allBlocks, station.id);
    const maps = mapsOnStation(allMaps, new Set(blocks.map((block) => block.id)));
    await writeAll(
      blocks.map((block) => shiftBlock(block, reverse)),
      maps.map((map) => shiftMapDoc(map, reverse)),
      { ...station, correction: ZERO_SHIFT, lastAlignedAt: null, history: [] }
    );
    return reverse;
  }

  const paddockIds = new Set(last.paddockIds);
  const mapIds = new Set(last.mapIds);
  const restored: RtkStation = {
    ...station,
    correction: last.previousCorrection,
    lastAlignedAt: last.previousAlignedAt,
    history: history.slice(0, -1),
  };

  if (last.contentsOnly) {
    const later = new Set(
      mapsWithin(
        allMaps.filter((map) => !mapIds.has(map.id) && map.createdAt >= last.appliedAt),
        allBlocks,
        paddockIds
      ).found.map(({ map }) => map.id)
    );
    const maps = allMaps.filter((map) => mapIds.has(map.id) || later.has(map.id));
    await writeAll([], moveContents(maps, allBlocks, reverse), restored);
    return reverse;
  }

  const blocks = allBlocks.filter((block) => paddockIds.has(block.id));
  const maps = allMaps.filter(
    (map) =>
      mapIds.has(map.id) ||
      (map.paddockId != null && paddockIds.has(map.paddockId) && map.createdAt >= last.appliedAt)
  );
  await writeAll(
    blocks.map((block) => shiftBlock(block, reverse)),
    maps.map((map) => shiftMapDoc(map, reverse)),
    restored
  );
  return reverse;
}
