import {
  STORE_MAPS,
  idbDelete,
  idbGetAll,
  idbPut,
  idbPutAll,
} from '../../../src/lib/localDb';
import {
  PRESCRIPTION_MAPS_COLLECTION,
  type PrescriptionMapDoc,
  type PrescriptionMapKind,
  type PrescriptionZone,
  newMapId,
} from './prescriptionMapTypes';
import { DEFAULT_PRODUCT_UNIT, DEFAULT_RATE_UNIT } from './prescriptionUnits';
import {
  decodePrescriptionMapFromFirestore,
  sanitizePrescriptionMapForFirestore,
} from './prescriptionMapSanitize';

import { isHandDrawnMap } from './prescriptionMapLibrary';
import { tooManyZones, tooManyZonesMessage } from './zoneLimit';

/** A stored map with too many zones to open. Its zones stay in storage untouched. */
export type OversizedMap = { id: string; name: string; zoneCount: number };

type MapListener = (maps: PrescriptionMapDoc[], oversized: OversizedMap[]) => void;

const listeners = new Set<MapListener>();

export function emptyPrescriptionMap(
  overrides: Partial<PrescriptionMapDoc> & { name: string }
): PrescriptionMapDoc {
  const now = new Date().toISOString();
  const id = overrides.id ?? newMapId();
  return {
    id,
    name: overrides.name,
    paddockId: overrides.paddockId ?? null,
    kind: overrides.kind ?? 'prescription',
    productLabel: overrides.productLabel ?? '',
    rateUnit: overrides.rateUnit ?? DEFAULT_RATE_UNIT,
    productUnit: overrides.productUnit ?? DEFAULT_PRODUCT_UNIT,
    zones: overrides.zones ?? [],
    traceOverlay: overrides.traceOverlay ?? null,
    createdAt: overrides.createdAt ?? now,
    updatedAt: now,
  };
}

function storedZoneCount(row: Record<string, unknown>): number {
  const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
  return count(row.zones) + count(row.outsideZones);
}

async function readMaps(): Promise<{ maps: PrescriptionMapDoc[]; oversized: OversizedMap[] }> {
  const rows = await idbGetAll<Record<string, unknown>>(STORE_MAPS);
  const maps: PrescriptionMapDoc[] = [];
  const oversized: OversizedMap[] = [];
  for (const row of rows) {
    const zoneCount = storedZoneCount(row);
    if (tooManyZones(zoneCount) && typeof row.id === 'string') {
      // Hidden drone packs were never opened here, so there is nothing to report.
      if (isHandDrawnMap(row as unknown as PrescriptionMapDoc)) {
        oversized.push({ id: row.id, name: typeof row.name === 'string' ? row.name : 'Map', zoneCount });
      }
      continue;
    }
    const decoded = decodePrescriptionMapFromFirestore(row);
    if (decoded) maps.push(decoded);
  }
  maps.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { maps, oversized };
}

export async function listPrescriptionMaps(): Promise<PrescriptionMapDoc[]> {
  return (await readMaps()).maps;
}

export async function listOversizedMaps(): Promise<OversizedMap[]> {
  return (await readMaps()).oversized;
}

export async function notifyMaps(): Promise<void> {
  const { maps, oversized } = await readMaps();
  for (const listener of listeners) listener(maps, oversized);
}

export function subscribePrescriptionMaps(_farmId: string, onData: MapListener): () => void {
  listeners.add(onData);
  void readMaps().then(
    ({ maps, oversized }) => onData(maps, oversized),
    (err) => {
      console.error('[prescription_map] local subscribe failed', err);
      onData([], []);
    }
  );
  return () => {
    listeners.delete(onData);
  };
}

function prepareForSave(map: PrescriptionMapDoc, updatedAt: string): PrescriptionMapDoc {
  const count = storedZoneCount(map);
  if (tooManyZones(count)) throw new Error(tooManyZonesMessage(map.name, count));
  return sanitizePrescriptionMapForFirestore({
    ...map,
    paddockId: map.paddockId ?? null,
    updatedAt,
  });
}

export async function savePrescriptionMap(
  _farmId: string,
  map: PrescriptionMapDoc
): Promise<PrescriptionMapDoc> {
  const inMemory = prepareForSave(map, new Date().toISOString());
  await idbPut(STORE_MAPS, inMemory);
  await notifyMaps();
  return inMemory;
}

/** Save several maps together. The first one sorts to the top of the list. */
export async function savePrescriptionMaps(maps: PrescriptionMapDoc[]): Promise<PrescriptionMapDoc[]> {
  const now = Date.now();
  const saved = maps.map((map, i) => prepareForSave(map, new Date(now - i).toISOString()));
  await idbPutAll({ [STORE_MAPS]: saved });
  await notifyMaps();
  return saved;
}

export async function deletePrescriptionMap(_farmId: string, mapId: string): Promise<void> {
  await idbDelete(STORE_MAPS, mapId);
  await notifyMaps();
}

export function duplicateMapForEdit(
  source: PrescriptionMapDoc,
  name: string,
  kind: PrescriptionMapKind = 'prescription'
): PrescriptionMapDoc {
  const zones: PrescriptionZone[] = source.zones.map((z) => ({
    ...z,
    id: `${z.id}_copy`,
  }));
  return emptyPrescriptionMap({
    name,
    paddockId: source.paddockId,
    kind,
    productLabel: source.productLabel,
    rateUnit: source.rateUnit,
    zones,
  });
}

void PRESCRIPTION_MAPS_COLLECTION;
