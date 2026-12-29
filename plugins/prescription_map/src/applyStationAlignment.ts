import { useMapStore } from '../../../src/lib/mapStore';
import {
  mapsOnStation,
  nextStationCorrection,
  paddocksOnStation,
  type RtkStation,
} from '../../../src/lib/rtkStation';
import { useRtkStationStore } from '../../../src/lib/rtkStationStore';
import { shiftBlock, shiftIsZero, shiftMapDoc, type GpsShift } from './gpsAlign';
import { listPrescriptionMaps, savePrescriptionMap } from './prescriptionMapFirestore';
import type { PrescriptionMapDoc } from './prescriptionMapTypes';

export async function applyStationAlignment(args: {
  farmId: string;
  station: RtkStation;
  shift: GpsShift;
  maps?: PrescriptionMapDoc[];
}): Promise<void> {
  if (shiftIsZero(args.shift)) {
    throw new Error('GPS alignment needs a non-zero shift.');
  }
  const blocks = paddocksOnStation(useMapStore.getState().blocks, args.station.id);
  if (blocks.length === 0) {
    throw new Error('Assign at least one paddock to this RTK station before applying the correction.');
  }
  const paddockIds = new Set(blocks.map((block) => block.id));
  const saveBlock = useMapStore.getState().saveBlock;
  for (const block of blocks) {
    await saveBlock(shiftBlock(block, args.shift));
  }
  const maps = args.maps ?? (await listPrescriptionMaps());
  for (const map of mapsOnStation(maps, paddockIds)) {
    await savePrescriptionMap(args.farmId, shiftMapDoc(map, args.shift));
  }
  await useRtkStationStore.getState().saveStation(nextStationCorrection(args.station, args.shift));
}
