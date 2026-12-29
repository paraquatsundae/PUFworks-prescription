import {
  STORE_MAPS,
  idbDelete,
  idbGetAll,
  idbPut,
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

type MapListener = (maps: PrescriptionMapDoc[]) => void;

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

async function readMaps(): Promise<PrescriptionMapDoc[]> {
  const rows = await idbGetAll<Record<string, unknown>>(STORE_MAPS);
  const maps: PrescriptionMapDoc[] = [];
  for (const row of rows) {
    const decoded = decodePrescriptionMapFromFirestore(row);
    if (decoded) maps.push(decoded);
  }
  maps.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return maps;
}

export async function listPrescriptionMaps(): Promise<PrescriptionMapDoc[]> {
  return readMaps();
}

async function notifyMaps(): Promise<void> {
  const maps = await readMaps();
  for (const listener of listeners) listener(maps);
}

export function subscribePrescriptionMaps(
  _farmId: string,
  onData: (maps: PrescriptionMapDoc[]) => void
): () => void {
  listeners.add(onData);
  void readMaps().then(onData, (err) => {
    console.error('[prescription_map] local subscribe failed', err);
    onData([]);
  });
  return () => {
    listeners.delete(onData);
  };
}

export async function savePrescriptionMap(
  _farmId: string,
  map: PrescriptionMapDoc
): Promise<PrescriptionMapDoc> {
  const updatedAt = new Date().toISOString();
  const inMemory = sanitizePrescriptionMapForFirestore({
    ...map,
    paddockId: map.paddockId ?? null,
    updatedAt,
  });
  await idbPut(STORE_MAPS, inMemory);
  await notifyMaps();
  return inMemory;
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
