import { useEffect, useMemo, useState } from 'react';
import { MapContainer, Rectangle } from 'react-leaflet';
import {
  BBOX_BUFFER_M,
  CENTER_HALF_EXTENT_M,
  bufferBbox,
  bboxCenter,
  clearBasemapPack,
  formatPackBytes,
  getBasemapPack,
  planPackZoom,
  squareBboxAround,
  tileProxyAvailable,
  type BasemapPack,
  type LatLngBoundsLiteral,
} from '../lib/basemapPack';
import { downloadBasemapPack } from '../lib/tileDownloader';
import { LOCAL_PROJECT_ID } from '../lib/project';
import { useMapStore } from '../lib/mapStore';
import { blocksToLeafletBounds } from '../lib/farmBounds';
import { ImageryPreviewTileLayer } from '../components/map/CachedTileLayer';

type NominatimResult = {
  display_name: string;
  lat: string;
  lon: string;
  boundingbox?: [string, string, string, string];
};

function nominatimToBbox(result: NominatimResult): LatLngBoundsLiteral {
  if (result.boundingbox && result.boundingbox.length === 4) {
    const [south, north, west, east] = result.boundingbox.map(Number);
    return bufferBbox({ south, north, west, east }, BBOX_BUFFER_M);
  }
  return squareBboxAround(parseFloat(result.lat), parseFloat(result.lon), CENTER_HALF_EXTENT_M);
}

function boundsFromPaddocks(blocks: ReturnType<typeof useMapStore.getState>['blocks']): LatLngBoundsLiteral | null {
  const leaflet = blocksToLeafletBounds(blocks);
  if (!leaflet) return null;
  return bufferBbox(
    { south: leaflet[0][0], west: leaflet[0][1], north: leaflet[1][0], east: leaflet[1][1] },
    400
  );
}

export function SatellitePage() {
  const { blocks, loadData } = useMapStore();
  const [pack, setPack] = useState<BasemapPack | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [selected, setSelected] = useState<{ label: string; bbox: LatLngBoundsLiteral } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [canDownload, setCanDownload] = useState<boolean | null>(null);

  useEffect(() => {
    void loadData();
    void getBasemapPack(LOCAL_PROJECT_ID).then(setPack, () => setPack(null));
    void tileProxyAvailable().then(setCanDownload, () => setCanDownload(false));
  }, [loadData]);

  const paddockBbox = useMemo(() => boundsFromPaddocks(blocks), [blocks]);
  const preview = selected?.bbox ?? pack?.bbox ?? paddockBbox;
  const center = preview ? bboxCenter(preview) : { lat: -33.92, lng: 115.08 };
  const zoomPlan = preview ? planPackZoom(preview) : null;

  const search = async () => {
    setError(null);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}`;
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Place search failed.');
      setResults((await response.json()) as NominatimResult[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Place search needs a network connection.');
    }
  };

  const download = async (bbox: LatLngBoundsLiteral, label: string) => {
    setBusy(true);
    setError(null);
    try {
      const next = await downloadBasemapPack({
        farmId: LOCAL_PROJECT_ID,
        label,
        bbox,
        onProgress: (p) => setProgress(`${p.percent}% · ${p.done}/${p.total} tiles`),
      });
      setPack(next);
      setProgress(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 space-y-4 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Offline satellite</h1>
        <p className="text-sm text-slate-500">
          {canDownload == null
            ? 'Live satellite maps use Esri World Imagery while you are online. GeoTIFF and drone photos can still be placed as trace underlays with no download.'
            : canDownload
              ? 'Download Landgate imagery while you have a network. After that the maps use the saved tiles with no connection. GeoTIFF and drone photos can still be placed as trace underlays with no download.'
              : 'This page uses Esri World Imagery while you are online. Offline pack download is available in the desktop app. GeoTIFF and drone photos can still be placed as trace underlays with no download.'}
        </p>
      </div>

      {pack && (
        <div className="rounded-xl border bg-white p-3 text-sm">
          Saved pack: {pack.label} · {pack.tileCount} tiles · {formatPackBytes(pack.bytes)} · zoom{' '}
          {pack.minZoom}–{pack.maxZoom}
          <button
            type="button"
            className="ml-3 text-red-700"
            onClick={() => {
              void clearBasemapPack(LOCAL_PROJECT_ID).then(() => setPack(null));
            }}
          >
            Clear
          </button>
        </div>
      )}

      {canDownload && paddockBbox && (
        <button
          type="button"
          disabled={busy}
          className="px-3 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold disabled:opacity-40"
          onClick={() => void download(paddockBbox, 'Paddocks')}
        >
          Download imagery around current paddocks
        </button>
      )}

      {canDownload && <div className="flex gap-2">
        <input
          className="flex-1 rounded-lg border px-3 py-2 text-sm"
          placeholder="Search a place"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="px-3 py-2 rounded-lg border text-sm" onClick={() => void search()}>
          Search
        </button>
      </div>}
      {canDownload && results.length > 0 && (
        <ul className="rounded-xl border bg-white divide-y text-sm">
          {results.slice(0, 6).map((result) => (
            <li key={`${result.lat},${result.lon},${result.display_name}`}>
              <button
                type="button"
                className="w-full text-left px-3 py-2 hover:bg-slate-50"
                onClick={() =>
                  setSelected({ label: result.display_name, bbox: nominatimToBbox(result) })
                }
              >
                {result.display_name}
              </button>
            </li>
          ))}
        </ul>
      )}

      {canDownload && selected && zoomPlan && (
        <div className="rounded-xl border bg-white p-3 space-y-2 text-sm">
          <p>{selected.label}</p>
          <p>
            About {zoomPlan.tileCount} tiles, zoom {zoomPlan.minZoom}–{zoomPlan.maxZoom}
          </p>
          <button
            type="button"
            disabled={busy}
            className="px-3 py-2 rounded-lg bg-orange-600 text-white font-semibold disabled:opacity-40"
            onClick={() => void download(selected.bbox, selected.label)}
          >
            Download this region
          </button>
        </div>
      )}

      {progress && <p className="text-sm text-slate-600">{progress}</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}

      {preview && (
        <div className="h-72 rounded-xl overflow-hidden border">
          <MapContainer center={[center.lat, center.lng]} zoom={12} className="h-full w-full">
            <ImageryPreviewTileLayer />
            <Rectangle
              bounds={[
                [preview.south, preview.west],
                [preview.north, preview.east],
              ]}
            />
          </MapContainer>
        </div>
      )}
    </div>
  );
}
