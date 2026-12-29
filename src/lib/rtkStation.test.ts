import { describe, expect, it } from 'vitest';
import {
  emptyStation,
  mapsOnStation,
  nextStationCorrection,
  paddockNeedsDefaultStation,
  paddocksOnStation,
  stationShiftForPaddock,
} from './rtkStation';
import type { OrchardBlock } from './mapStoreTypes';
import type { PrescriptionMapDoc } from '../../plugins/prescription_map/src/prescriptionMapTypes';

const paddock = (id: string, stationId: string | null): OrchardBlock => ({
  id,
  name: id,
  cultivar: '',
  density: '',
  irrigation: '',
  geojson: null,
  rtkStationId: stationId,
});

describe('rtkStation', () => {
  it('groups paddocks that share one RTK station', () => {
    const blocks = [paddock('a', 'rtk1'), paddock('b', 'rtk2'), paddock('c', 'rtk1')];
    expect(paddocksOnStation(blocks, 'rtk1').map((block) => block.id)).toEqual(['a', 'c']);
  });

  it('adds a new alignment pass onto the station correction', () => {
    const station = emptyStation('North base');
    const next = nextStationCorrection(station, { eastM: 2, northM: -1.5 });
    expect(next.correction).toEqual({ eastM: 2, northM: -1.5 });
    const again = nextStationCorrection(next, { eastM: 0.5, northM: 0.5 });
    expect(again.correction).toEqual({ eastM: 2.5, northM: -1 });
  });

  it('treats paddocks saved before stations existed as needing a default station', () => {
    expect(paddockNeedsDefaultStation(paddock('legacy', null))).toBe(false);
    const legacy = { ...paddock('legacy', null) };
    delete legacy.rtkStationId;
    expect(paddockNeedsDefaultStation(legacy)).toBe(true);
  });

  it('selects every map that belongs to paddocks on the station', () => {
    const maps = [
      { id: 'm1', paddockId: 'a' },
      { id: 'm2', paddockId: 'b' },
      { id: 'm3', paddockId: 'c' },
      { id: 'm4', paddockId: null },
    ] as PrescriptionMapDoc[];
    expect(mapsOnStation(maps, new Set(['a', 'c'])).map((map) => map.id)).toEqual(['m1', 'm3']);
  });

  it('returns the saved station correction for a later paddock import', () => {
    const station = nextStationCorrection(emptyStation('North base'), { eastM: 3, northM: 1 });
    expect(stationShiftForPaddock({ rtkStationId: station.id }, [station])).toEqual({
      eastM: 3,
      northM: 1,
    });
    expect(stationShiftForPaddock({ rtkStationId: station.id }, [emptyStation('Other')])).toBeNull();
  });
});
