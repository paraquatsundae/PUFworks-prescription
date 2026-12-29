import { create } from 'zustand';
import type { OrchardBlock } from './mapStoreTypes';
import { STORE_PADDOCKS, idbDelete, idbGetAll, idbPut } from './localDb';
import { LOCAL_PROJECT_ID } from './project';

export type { OrchardBlock };

type MapState = {
  blocks: OrchardBlock[];
  loadData: (farmId?: string) => Promise<void>;
  saveBlock: (block: OrchardBlock) => Promise<void>;
  removeBlock: (id: string) => Promise<void>;
};

export const useMapStore = create<MapState>((set, get) => ({
  blocks: [],
  loadData: async () => {
    const blocks = await idbGetAll<OrchardBlock>(STORE_PADDOCKS);
    blocks.sort((a, b) => a.name.localeCompare(b.name));
    set({ blocks });
  },
  saveBlock: async (block) => {
    const next = { ...block, updatedAt: new Date().toISOString() };
    await idbPut(STORE_PADDOCKS, next);
    const blocks = [...get().blocks.filter((item) => item.id !== next.id), next].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    set({ blocks });
  },
  removeBlock: async (id) => {
    await idbDelete(STORE_PADDOCKS, id);
    set({ blocks: get().blocks.filter((item) => item.id !== id) });
  },
}));

export function newPaddockId(): string {
  return `pad_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyPaddock(
  name: string,
  geojson: OrchardBlock['geojson'],
  areaHa?: number
): OrchardBlock {
  return {
    id: newPaddockId(),
    name,
    cultivar: '',
    density: '',
    irrigation: '',
    areaHa,
    geojson,
    rtkStationId: null,
  };
}

void LOCAL_PROJECT_ID;
