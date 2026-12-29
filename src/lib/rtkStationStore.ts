import { create } from 'zustand';
import { STORE_STATIONS, idbDelete, idbGetAll, idbPut } from './localDb';
import { emptyStation, paddockNeedsDefaultStation, parseStation, type RtkStation } from './rtkStation';
import { useMapStore } from './mapStore';
import type { OrchardBlock } from './mapStoreTypes';

type StationState = {
  stations: RtkStation[];
  loadStations: () => Promise<RtkStation[]>;
  saveStation: (station: RtkStation) => Promise<void>;
  removeStation: (id: string) => Promise<void>;
  ensureDefaultStation: () => Promise<RtkStation>;
};

let ensuringDefault: Promise<RtkStation> | null = null;

export const useRtkStationStore = create<StationState>((set, get) => ({
  stations: [],
  loadStations: async () => {
    const rows = await idbGetAll<unknown>(STORE_STATIONS);
    const stations = rows
      .map(parseStation)
      .filter((station): station is RtkStation => station != null)
      .sort((a, b) => a.name.localeCompare(b.name));
    set({ stations });
    return stations;
  },
  saveStation: async (station) => {
    const next = { ...station, updatedAt: new Date().toISOString() };
    await idbPut(STORE_STATIONS, next);
    const stations = [...get().stations.filter((item) => item.id !== next.id), next].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    set({ stations });
  },
  removeStation: async (id) => {
    await idbDelete(STORE_STATIONS, id);
    set({ stations: get().stations.filter((station) => station.id !== id) });
  },
  ensureDefaultStation: async () => {
    if (ensuringDefault) return ensuringDefault;
    ensuringDefault = (async () => {
      const stations = await get().loadStations();
      if (stations[0]) return stations[0];
      const created = emptyStation('RTK station');
      await get().saveStation(created);
      return created;
    })();
    try {
      return await ensuringDefault;
    } finally {
      ensuringDefault = null;
    }
  },
}));

export async function assignLegacyPaddocksToDefaultStation(): Promise<RtkStation> {
  const station = await useRtkStationStore.getState().ensureDefaultStation();
  const { blocks, saveBlock } = useMapStore.getState();
  for (const block of blocks) {
    if (paddockNeedsDefaultStation(block)) {
      await saveBlock({ ...block, rtkStationId: station.id });
    }
  }
  return station;
}

export async function withDefaultStation(block: OrchardBlock): Promise<OrchardBlock> {
  if (block.rtkStationId) return block;
  const station = await useRtkStationStore.getState().ensureDefaultStation();
  return { ...block, rtkStationId: station.id };
}
