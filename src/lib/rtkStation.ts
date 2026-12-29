import type { GpsShift } from '../../plugins/prescription_map/src/gpsAlign';
import { ZERO_SHIFT, addShift, shiftIsZero } from '../../plugins/prescription_map/src/gpsAlign';
import type { OrchardBlock } from './mapStoreTypes';
import type { PrescriptionMapDoc } from '../../plugins/prescription_map/src/prescriptionMapTypes';

/** One applied correction, kept so it can be undone. */
export type StationAlignment = {
  shift: GpsShift;
  appliedAt: string;
  previousCorrection: GpsShift;
  previousAlignedAt: string | null;
  paddockIds: string[];
  mapIds: string[];
  /** True when only map contents moved. Older entries also moved the boundaries. */
  contentsOnly?: boolean;
};

export type RtkStation = {
  id: string;
  name: string;
  /** Cumulative correction applied to map contents on this station. */
  correction: GpsShift;
  lastAlignedAt: string | null;
  updatedAt: string;
  /** Applied corrections, oldest first. */
  history?: StationAlignment[];
};

function parseShift(raw: unknown): GpsShift | null {
  const shift = raw as GpsShift | null | undefined;
  return shift && Number.isFinite(shift.eastM) && Number.isFinite(shift.northM)
    ? { eastM: shift.eastM, northM: shift.northM }
    : null;
}

function parseIds(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
}

function parseHistory(raw: unknown): StationAlignment[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const value = item as Record<string, unknown>;
    const shift = parseShift(value.shift);
    const previousCorrection = parseShift(value.previousCorrection);
    if (!shift || !previousCorrection || typeof value.appliedAt !== 'string') return [];
    return [
      {
        shift,
        appliedAt: value.appliedAt,
        previousCorrection,
        previousAlignedAt: typeof value.previousAlignedAt === 'string' ? value.previousAlignedAt : null,
        paddockIds: parseIds(value.paddockIds),
        mapIds: parseIds(value.mapIds),
        contentsOnly: value.contentsOnly === true,
      },
    ];
  });
}

export function newStationId(): string {
  return `rtk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function emptyStation(name: string): RtkStation {
  const now = new Date().toISOString();
  return {
    id: newStationId(),
    name: name.trim() || 'RTK station',
    correction: ZERO_SHIFT,
    lastAlignedAt: null,
    updatedAt: now,
  };
}

export function parseStation(raw: unknown): RtkStation | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  const correction = value.correction as GpsShift | undefined;
  return {
    id: value.id,
    name: value.name,
    correction:
      correction && Number.isFinite(correction.eastM) && Number.isFinite(correction.northM)
        ? { eastM: correction.eastM, northM: correction.northM }
        : ZERO_SHIFT,
    lastAlignedAt: typeof value.lastAlignedAt === 'string' ? value.lastAlignedAt : null,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
    history: parseHistory(value.history),
  };
}

export function paddocksOnStation(blocks: OrchardBlock[], stationId: string | null): OrchardBlock[] {
  if (!stationId) return [];
  return blocks.filter((block) => block.rtkStationId === stationId);
}

export function stationCorrection(station: RtkStation | null | undefined): GpsShift {
  return station?.correction ?? ZERO_SHIFT;
}

export function nextStationCorrection(station: RtkStation, shift: GpsShift): RtkStation {
  return {
    ...station,
    correction: addShift(station.correction ?? ZERO_SHIFT, shift),
    lastAlignedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function stationHasCorrection(station: RtkStation | null | undefined): boolean {
  return Boolean(station && !shiftIsZero(station.correction ?? ZERO_SHIFT));
}

/** Existing paddocks stored before stations existed have no rtkStationId field. */
export function paddockNeedsDefaultStation(block: OrchardBlock): boolean {
  return block.rtkStationId === undefined;
}

export function mapsOnStation(
  maps: PrescriptionMapDoc[],
  paddockIds: Set<string>
): PrescriptionMapDoc[] {
  return maps.filter((map) => Boolean(map.paddockId && paddockIds.has(map.paddockId)));
}

export function stationShiftForPaddock(
  paddock: { rtkStationId?: string | null } | null | undefined,
  stations: RtkStation[]
): GpsShift | null {
  if (!paddock?.rtkStationId) return null;
  const station = stations.find((item) => item.id === paddock.rtkStationId);
  if (!station || shiftIsZero(station.correction ?? ZERO_SHIFT)) return null;
  return station.correction;
}
