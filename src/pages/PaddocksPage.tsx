import { useEffect, useMemo, useState } from 'react';
import { MapContainer, useMap } from 'react-leaflet';
import L from '../lib/leaflet-setup';
import { useMapStore, emptyPaddock } from '../lib/mapStore';
import { LOCAL_PROJECT_ID } from '../lib/project';
import { paddocksFromFile } from '../lib/importPaddocks';
import { useRtkStationStore, assignLegacyPaddocksToDefaultStation, withDefaultStation } from '../lib/rtkStationStore';
import { polygonFeatureFromRing, areaHaFromRing, type LonLat } from '../lib/boundaryGeometry';
import { blocksToLeafletBounds } from '../lib/farmBounds';
import { getBasemapPack, type BasemapPack } from '../lib/basemapPack';
import { OrchardMapBasemapLayers } from '../components/map/OrchardMapBasemapLayers';
import { PaddockNameLayer } from '../components/map/PaddockNameLayer';
import { asFeature } from '../lib/paddockExclusions';

function DrawPaddock({
  drawing,
  onDone,
}: {
  drawing: boolean;
  onDone: (ring: LonLat[]) => void;
}) {
  const map = useMap();
  useEffect(() => {
    if (!drawing) return;
    const drawer = new L.Draw.Polygon(map as L.DrawMap, {
      allowIntersection: false,
      showArea: true,
    });
    drawer.enable();
    const onCreated = (event: L.LeafletEvent) => {
      const layer = (event as L.DrawEvents.Created).layer as L.Polygon;
      const latlngs = layer.getLatLngs();
      const ringLatLng = (Array.isArray(latlngs[0]) ? latlngs[0] : latlngs) as L.LatLng[];
      const ring: LonLat[] = ringLatLng.map((pt) => [pt.lng, pt.lat]);
      if (ring.length >= 3) onDone(ring);
    };
    map.on(L.Draw.Event.CREATED, onCreated);
    return () => {
      drawer.disable();
      map.off(L.Draw.Event.CREATED, onCreated);
    };
  }, [drawing, map, onDone]);
  return null;
}

function FitPaddocks({ blocks }: { blocks: ReturnType<typeof useMapStore.getState>['blocks'] }) {
  const map = useMap();
  useEffect(() => {
    const bounds = blocksToLeafletBounds(blocks);
    if (bounds) map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
  }, [map, blocks]);
  return null;
}

function PaddockOutlines() {
  const map = useMap();
  const blocks = useMapStore((s) => s.blocks);
  useEffect(() => {
    const group = L.featureGroup().addTo(map);
    for (const block of blocks) {
      const feature = asFeature(block.geojson);
      if (!feature) continue;
      L.geoJSON(feature, { style: { color: '#4f46e5', weight: 3, fillOpacity: 0.25 } }).addTo(group);
    }
    return () => {
      map.removeLayer(group);
    };
  }, [map, blocks]);
  return null;
}

export function PaddocksPage() {
  const { blocks, loadData, saveBlock, removeBlock } = useMapStore();
  const { stations, loadStations } = useRtkStationStore();
  const [drawing, setDrawing] = useState(false);
  const [name, setName] = useState('New paddock');
  const [error, setError] = useState<string | null>(null);
  const [pack, setPack] = useState<BasemapPack | null>(null);

  useEffect(() => {
    void (async () => {
      await loadData();
      await loadStations();
      await assignLegacyPaddocksToDefaultStation();
    })();
    void getBasemapPack(LOCAL_PROJECT_ID).then(setPack, () => setPack(null));
  }, [loadData, loadStations]);

  const center = useMemo(() => {
    const bounds = blocksToLeafletBounds(blocks);
    if (!bounds) return [-33.9249, 115.075] as [number, number];
    return [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2] as [number, number];
  }, [blocks]);

  const finishDraw = async (ring: LonLat[]) => {
    const closed = polygonFeatureFromRing(ring);
    await saveBlock(await withDefaultStation(emptyPaddock(name.trim() || 'Paddock', closed, areaHaFromRing(ring))));
    setDrawing(false);
  };

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Paddocks</h1>
          <p className="text-sm text-slate-500">Import a boundary file, or draw a paddock on the map.</p>
        </div>
        <label className="ml-auto inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm cursor-pointer">
          Import boundaries
          <input
            type="file"
            accept=".kml,.xml,.zip,.shp,.dbf,.shx,.prj,.cpg,.geojson,.json,.gjson"
            multiple
            className="sr-only"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (files.length === 0) return;
              setError(null);
              void paddocksFromFile(files)
                .then(async (next) => {
                  if (next.length === 0) throw new Error('No paddock polygons in that file.');
                  for (const block of next) await saveBlock(await withDefaultStation(block));
                })
                .catch((err) => setError(err instanceof Error ? err.message : 'Import failed.'));
            }}
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-sm">
          <span className="text-xs text-slate-500 block mb-1">Name for a drawn paddock</span>
          <input
            className="rounded-lg border px-3 py-2"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold"
          onClick={() => setDrawing((v) => !v)}
        >
          {drawing ? 'Cancel draw' : 'Draw paddock'}
        </button>
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}

      <div className="h-[min(70vh,720px)] rounded-xl overflow-hidden border">
        <MapContainer center={center} zoom={14} className="h-full w-full">
          <OrchardMapBasemapLayers
            farmId={LOCAL_PROJECT_ID}
            mapLayer="satellite"
            basemapPack={pack}
            isOnline={typeof navigator === 'undefined' ? true : navigator.onLine}
          />
          <PaddockOutlines />
          <PaddockNameLayer blocks={blocks} />
          <FitPaddocks blocks={blocks} />
          <DrawPaddock drawing={drawing} onDone={(ring) => void finishDraw(ring)} />
        </MapContainer>
      </div>

      <ul className="divide-y rounded-xl border bg-white">
        {blocks.length === 0 && <li className="p-3 text-sm text-slate-500">No paddocks yet.</li>}
        {blocks.map((block) => (
          <li key={block.id} className="p-3 flex items-center gap-3">
            <div className="mr-auto">
              <p className="font-medium text-slate-800">{block.name}</p>
              <p className="text-xs text-slate-500">{block.areaHa != null ? `${block.areaHa} ha` : 'Area unknown'}</p>
            </div>
            <label className="text-xs text-slate-600">
              RTK station
              <select
                className="mt-1 block rounded-lg border px-2 py-1.5 text-sm"
                value={block.rtkStationId ?? ''}
                onChange={(e) => {
                  void saveBlock({ ...block, rtkStationId: e.target.value || null });
                }}
              >
                <option value="">Unassigned</option>
                {stations.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="text-sm text-red-700"
              onClick={() => {
                if (window.confirm(`Delete paddock "${block.name}"?`)) void removeBlock(block.id);
              }}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
