import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, useMap } from 'react-leaflet';
import { LOCAL_PROJECT_ID } from '../lib/project';
import { useMapStore } from '../lib/mapStore';
import { useRtkStationStore, assignLegacyPaddocksToDefaultStation } from '../lib/rtkStationStore';
import { emptyStation, paddocksOnStation, stationHasCorrection } from '../lib/rtkStation';
import { blocksToLeafletBounds } from '../lib/farmBounds';
import { getBasemapPack, type BasemapPack } from '../lib/basemapPack';
import { OrchardMapBasemapLayers } from '../components/map/OrchardMapBasemapLayers';
import { PaddockNameLayer } from '../components/map/PaddockNameLayer';
import { asFeature } from '../lib/paddockExclusions';
import type { OrchardBlock } from '../lib/mapStoreTypes';
import L from '../lib/leaflet-setup';
import { useTraceOverlay } from '../../plugins/prescription_map/src/useTraceOverlay';
import { TraceOverlayLayers } from '../../plugins/prescription_map/src/TraceOverlay';
import { GpsAlignControls } from '../../plugins/prescription_map/src/GpsAlignControls';
import { GpsAlignLayer } from '../../plugins/prescription_map/src/GpsAlignLayer';
import { usePrescriptionMaps } from '../../plugins/prescription_map/src/usePrescriptionMaps';
import { clipperCache, paddockForMap } from '../../plugins/prescription_map/src/mapContentCorrection';
import type { PrescriptionMapDoc } from '../../plugins/prescription_map/src/prescriptionMapTypes';
import {
  applyStationAlignment,
  undoMovesBoundaries,
  undoStationAlignment,
  undoableShift,
} from '../../plugins/prescription_map/src/applyStationAlignment';
import {
  ZERO_SHIFT,
  addShift,
  averageGpsPoint,
  averagePassShift,
  formatShift,
  newPassId,
  parseGpsFields,
  parseHeading,
  passCorrection,
  shiftPolygon,
  shiftPlacement,
  shiftTooLarge,
  shiftTooLargeMessage,
  type GpsPass,
  type GpsPoint,
  type GpsShift,
} from '../../plugins/prescription_map/src/gpsAlign';
import { boundsFromPlacement, placementFromBounds } from '../../plugins/prescription_map/src/tracePlacement';
import type { TraceImageBounds } from '../../plugins/prescription_map/src/traceTiff';

function StationOutlines({ blocks }: { blocks: OrchardBlock[] }) {
  const map = useMap();
  useEffect(() => {
    const group = L.featureGroup().addTo(map);
    for (const block of blocks) {
      const feature = asFeature(block.geojson);
      if (!feature) continue;
      L.geoJSON(feature, { style: { color: '#4f46e5', weight: 3, fillOpacity: 0.18 } }).addTo(group);
    }
    return () => {
      map.removeLayer(group);
    };
  }, [map, blocks]);
  return null;
}

/** Saved zones of one map, moved by the preview correction. */
function ContentsPreview({ doc, shift }: { doc: PrescriptionMapDoc | null; shift: GpsShift }) {
  const map = useMap();
  useEffect(() => {
    if (!doc) return;
    const coordinates = doc.zones
      .filter((zone) => !zone.isPaddockBase)
      .flatMap((zone) => {
        const moved = shiftPolygon(zone.geojson, shift);
        return moved.type === 'Polygon' ? [moved.coordinates] : moved.coordinates;
      });
    if (coordinates.length === 0) return;
    const pane = map.getPane('rxPreview') ?? map.createPane('rxPreview');
    pane.style.zIndex = '450';
    pane.style.pointerEvents = 'none';
    const renderer = L.canvas({ pane: 'rxPreview' });
    const layer = L.geoJSON({ type: 'MultiPolygon', coordinates } as GeoJSON.MultiPolygon, {
      interactive: false,
      style: { renderer, color: '#ea580c', weight: 2, fillOpacity: 0.35 } as L.PathOptions,
    }).addTo(map);
    return () => {
      map.removeLayer(layer);
    };
  }, [map, doc, shift]);
  return null;
}

function unionImageBounds(images: { bounds: TraceImageBounds | null }[]): TraceImageBounds | null {
  const boxes = images.map((image) => image.bounds).filter((bounds): bounds is TraceImageBounds => Boolean(bounds));
  if (boxes.length === 0) return null;
  let south = boxes[0][0][0];
  let west = boxes[0][0][1];
  let north = boxes[0][1][0];
  let east = boxes[0][1][1];
  for (const [[boxSouth, boxWest], [boxNorth, boxEast]] of boxes) {
    south = Math.min(south, boxSouth);
    west = Math.min(west, boxWest);
    north = Math.max(north, boxNorth);
    east = Math.max(east, boxEast);
  }
  return [
    [south, west],
    [north, east],
  ];
}

function FrameStation({
  blocks,
  imageKey,
  images,
}: {
  blocks: OrchardBlock[];
  imageKey: string;
  images: { bounds: TraceImageBounds | null }[];
}) {
  const map = useMap();
  useEffect(() => {
    const imageBounds = unionImageBounds(images);
    if (imageBounds) {
      map.fitBounds(imageBounds, { padding: [32, 32], maxZoom: 17, animate: false });
      return;
    }
    const bounds = blocksToLeafletBounds(blocks);
    if (bounds) map.fitBounds(bounds, { padding: [32, 32], maxZoom: 17, animate: false });
    // Reframe when the station or uploaded image set changes, not while a photo is dragged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, blocks, imageKey]);
  return null;
}

export function AlignmentPage() {
  const { blocks, loadData, saveBlock } = useMapStore();
  const { stations, loadStations, saveStation } = useRtkStationStore();
  const [stationId, setStationId] = useState<string | null>(null);
  // New images start from the saved correction, so another measurement only adds the remainder.
  const trace = useTraceOverlay(
    () => stations.find((item) => item.id === stationId)?.correction ?? null
  );
  const { maps } = usePrescriptionMaps(LOCAL_PROJECT_ID);
  const [previewMapId, setPreviewMapId] = useState('');
  const [stationName, setStationName] = useState('RTK station');
  const [pack, setPack] = useState<BasemapPack | null>(null);
  const [picking, setPicking] = useState(false);
  const [mapPoint, setMapPoint] = useState<GpsPoint | null>(null);
  const [passes, setPasses] = useState<GpsPass[]>([]);
  const [headingText, setHeadingText] = useState('');
  const [latText, setLatText] = useState('');
  const [lonText, setLonText] = useState('');
  const [shift, setShift] = useState<GpsShift>(ZERO_SHIFT);
  const [applying, setApplying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dragAdjust, setDragAdjust] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  // Images moved by each correction applied on this page visit, per station.
  const shiftedImages = useRef(new Map<string, string[][]>());

  const station = stations.find((item) => item.id === stationId) ?? null;
  const stationBlocks = useMemo(() => paddocksOnStation(blocks, stationId), [blocks, stationId]);
  const lastShift = undoableShift(station);
  // A picked point is measured from the original position, so show that while picking.
  const previewShift = picking ? ZERO_SHIFT : shift;
  const stationMaps = useMemo(() => {
    const ids = new Set(stationBlocks.map((block) => block.id));
    const clipperFor = clipperCache();
    return maps.filter((doc) => {
      const block = paddockForMap(doc, blocks, clipperFor);
      return Boolean(block && ids.has(block.id));
    });
  }, [maps, blocks, stationBlocks]);
  const previewMaps = stationMaps.filter((doc) => doc.zones.some((zone) => !zone.isPaddockBase));
  const previewMap = previewMaps.find((doc) => doc.id === previewMapId) ?? null;
  const movesBoundaries = undoMovesBoundaries(station);
  const mapCount = `${stationMaps.length} saved map${stationMaps.length === 1 ? '' : 's'}`;
  const previewImages = useMemo(
    () =>
      trace.images.map((image) => {
        const placement = image.placement ?? (image.bounds ? placementFromBounds(image.bounds) : null);
        if (!placement) return image;
        const next = shiftPlacement(placement, previewShift);
        return { ...image, placement: next, bounds: boundsFromPlacement(next) };
      }),
    [previewShift, trace.images]
  );
  const placingImages = !picking && passes.length === 0;

  const resetPasses = useCallback(() => {
    setPicking(false);
    setMapPoint(null);
    setPasses([]);
    setHeadingText('');
    setLatText('');
    setLonText('');
    setShift(ZERO_SHIFT);
    setApplying(false);
    setDragAdjust(false);
    setPassError(null);
  }, []);

  const startPicking = () => {
    setPicking(true);
    setDragAdjust(false);
    setPassError(null);
  };

  const undoCorrection = () => {
    if (!station || !lastShift || applying) return;
    const what = station.history?.length ? 'the last correction' : 'the whole saved correction';
    if (
      !window.confirm(
        `Undo ${what} (${formatShift(lastShift)}) on ${station.name}? ${
          movesBoundaries
            ? 'An older version made this correction, so paddock boundaries and maps both move back.'
            : 'Map contents move back. Paddock boundaries stay where they are.'
        }`
      )
    ) {
      return;
    }
    setApplying(true);
    void undoStationAlignment(station.id)
      .then((reverse) => {
        const ids = shiftedImages.current.get(station.id)?.pop();
        if (ids) trace.shiftAllImages(reverse, ids);
        resetPasses();
      })
      .catch((err) => {
        window.alert(err instanceof Error ? err.message : 'Could not undo the station alignment.');
        setApplying(false);
      });
  };

  useEffect(() => {
    void (async () => {
      try {
        await loadData();
        await loadStations();
        const fallback = await assignLegacyPaddocksToDefaultStation();
        setStationId((currentId) => currentId ?? fallback.id);
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Could not load paddocks and RTK stations.');
      }
    })();
    void getBasemapPack(LOCAL_PROJECT_ID).then(setPack, () => setPack(null));
  }, [loadData, loadStations]);

  useEffect(() => {
    resetPasses();
  }, [stationId, resetPasses]);

  const center = useMemo(() => {
    const bounds = blocksToLeafletBounds(stationBlocks.length > 0 ? stationBlocks : blocks);
    if (!bounds) return [-33.9249, 115.075] as [number, number];
    return [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2] as [number, number];
  }, [blocks, stationBlocks]);

  const imageKey = trace.images.map((image) => image.id).join('|');

  return (
    <div className="p-4 space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Alignment</h1>
        <p className="text-sm text-slate-500">
          Fly a small section that includes the ground marker, upload those processed images, then
          drive the boom spray over the marker from different approach headings. The average
          correction moves the map contents on every paddock that uses the same RTK station.
          Paddock boundaries stay fixed.
        </p>
      </div>

      <div className="flex flex-wrap gap-3 items-end">
        <label className="text-sm">
          <span className="text-xs text-slate-500 block mb-1">RTK station</span>
          <select
            className="rounded-lg border px-3 py-2 min-w-56"
            value={stationId ?? ''}
            onChange={(e) => setStationId(e.target.value || null)}
          >
            {stations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="text-xs text-slate-500 block mb-1">New station name</span>
          <input
            className="rounded-lg border px-3 py-2"
            value={stationName}
            onChange={(e) => setStationName(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="px-3 py-2 rounded-lg border text-sm font-medium"
          onClick={() => {
            const created = emptyStation(stationName);
            void saveStation(created).then(() => setStationId(created.id));
          }}
        >
          Add station
        </button>
        <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm cursor-pointer">
          Upload processed images
          <input
            type="file"
            accept=".tif,.tiff,.png,.jpg,.jpeg,.webp"
            multiple
            className="sr-only"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              for (const file of files) void trace.addImageFile(file);
            }}
          />
        </label>
      </div>

      {loadError && <p className="text-sm text-red-700">{loadError}</p>}

      {station && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-slate-600">
            {stationBlocks.length} paddock{stationBlocks.length === 1 ? '' : 's'} and {mapCount} on{' '}
            {station.name}.
            {stationHasCorrection(station)
              ? ` Saved station correction: ${formatShift(station.correction)}.`
              : ' No station correction saved yet.'}
          </p>
          {lastShift && (
            <button
              type="button"
              disabled={applying}
              onClick={undoCorrection}
              className="px-3 py-1.5 rounded-lg border text-sm font-medium disabled:opacity-40"
            >
              Undo last correction
            </button>
          )}
        </div>
      )}

      {movesBoundaries && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          An older version saved this correction and moved the paddock boundaries with it. Undo it to
          put the boundaries back, then apply the correction again.
        </p>
      )}

      <div className="rounded-xl border bg-white p-3 space-y-2">
        <p className="text-sm font-medium text-slate-800">Paddocks on this station</p>
        <p className="text-xs text-slate-500">
          Tick every paddock that uses this RTK base. Applying a correction moves the map contents in all of them together.
        </p>
        <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-1 text-sm">
          {blocks.map((block) => (
            <li key={block.id}>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={block.rtkStationId === stationId}
                  onChange={(e) => {
                    void saveBlock({
                      ...block,
                      rtkStationId: e.target.checked ? stationId : null,
                    });
                  }}
                />
                {block.name}
              </label>
            </li>
          ))}
        </ul>
      </div>

      {previewMaps.length > 0 && (
        <label className="text-sm block">
          <span className="text-xs text-slate-500 block mb-1">Preview a saved map</span>
          <select
            className="rounded-lg border px-3 py-2 min-w-56"
            value={previewMap?.id ?? ''}
            onChange={(e) => setPreviewMapId(e.target.value)}
          >
            <option value="">None</option>
            {previewMaps.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="h-[min(70vh,760px)] rounded-xl overflow-hidden border">
        <MapContainer center={center} zoom={15} maxZoom={24} className="h-full w-full">
          <OrchardMapBasemapLayers
            farmId={LOCAL_PROJECT_ID}
            mapLayer="satellite"
            basemapPack={pack}
            isOnline={typeof navigator === 'undefined' ? true : navigator.onLine}
          />
          <TraceOverlayLayers
            images={previewImages}
            mapOpacity={0.7}
            zones={[]}
            blocks={stationBlocks}
            paddockId={null}
            selectedId={trace.selectedId}
            moving={placingImages}
            onMove={(id, placement) => {
              trace.setImagePlacement(
                id,
                shiftPlacement(placement, { eastM: -shift.eastM, northM: -shift.northM })
              );
            }}
          />
          <StationOutlines blocks={stationBlocks} />
          <ContentsPreview doc={previewMap} shift={previewShift} />
          <PaddockNameLayer blocks={stationBlocks} />
          <FrameStation blocks={stationBlocks} imageKey={imageKey} images={previewImages} />
          <GpsAlignLayer
            active
            picking={picking}
            adjusting={dragAdjust && Boolean(mapPoint && passes.length > 0) && !picking}
            mapPoint={mapPoint}
            gpsPoint={averageGpsPoint(passes)}
            passes={passes}
            shift={previewShift}
            onPickMapPoint={(point) => {
              const far = passes.map((pass) => passCorrection(point, pass)).find(shiftTooLarge);
              if (far) {
                setPassError(shiftTooLargeMessage(far));
                setPicking(false);
                return;
              }
              setPassError(null);
              setMapPoint(point);
              setPicking(false);
              const average = averagePassShift(point, passes);
              if (average) setShift(average);
            }}
            onShift={setShift}
          />
        </MapContainer>
      </div>

      {trace.images.length > 0 && (
        <ul className="text-sm text-slate-600 space-y-1">
          {trace.images.map((image) => (
            <li key={image.id} className="flex items-center gap-2">
              <button
                type="button"
                className={`underline ${image.id === trace.selectedId ? 'font-semibold text-slate-900' : ''}`}
                onClick={() => trace.setSelectedId(image.id)}
              >
                {image.name}
              </button>
              <button type="button" className="text-xs text-slate-500" onClick={() => trace.removeImage(image.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="px-3 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold"
          onClick={picking && mapPoint ? () => setPicking(false) : startPicking}
        >
          {picking && mapPoint
            ? 'Cancel and keep the current point'
            : mapPoint
              ? 'Click the marker again'
              : 'Click the marker on the map'}
        </button>
      </div>

      <GpsAlignControls
        active
        picking={picking}
        mapPoint={mapPoint}
        passes={passes}
        headingText={headingText}
        latText={latText}
        lonText={lonText}
        shift={shift}
        applying={applying}
        dragAdjust={dragAdjust}
        error={passError}
        canStart
        cancelLabel="Reset passes"
        onStart={() => undefined}
        onCancel={resetPasses}
        onHeadingText={setHeadingText}
        onLatText={setLatText}
        onLonText={setLonText}
        onAddPass={() => {
          if (!mapPoint) {
            window.alert('Click the marked point on the map or uploaded image first.');
            return;
          }
          const heading = parseHeading(headingText);
          if (heading == null) {
            window.alert('Set the approach heading for this pass.');
            return;
          }
          const parsed = parseGpsFields(latText, lonText);
          if (!parsed) {
            window.alert('Enter the boom spray latitude and longitude from the GPS screen.');
            return;
          }
          const pass = { id: newPassId(), headingDeg: heading, gps: parsed };
          const correction = passCorrection(mapPoint, pass);
          if (shiftTooLarge(correction)) {
            setPassError(shiftTooLargeMessage(correction));
            return;
          }
          setPassError(null);
          setDragAdjust(false);
          const nextPasses = [...passes, pass];
          setPasses(nextPasses);
          setLatText('');
          setLonText('');
          const average = averagePassShift(mapPoint, nextPasses);
          if (average) setShift(average);
        }}
        onRemovePass={(id) => {
          const nextPasses = passes.filter((pass) => pass.id !== id);
          setPasses(nextPasses);
          const average = mapPoint ? averagePassShift(mapPoint, nextPasses) : null;
          setShift(average ?? ZERO_SHIFT);
          setDragAdjust(false);
          setPassError(null);
        }}
        onPickAgain={startPicking}
        onCancelPick={() => setPicking(false)}
        onDragAdjust={(on) => {
          setPicking(false);
          setDragAdjust(on);
        }}
        onNudge={(eastM, northM) => setShift((current) => addShift(current, { eastM, northM }))}
        onMatch={() => {
          if (!mapPoint) return;
          setDragAdjust(false);
          const average = averagePassShift(mapPoint, passes);
          if (average) setShift(average);
        }}
        onApply={() => {
          if (!station) {
            window.alert('Choose an RTK station first.');
            return;
          }
          const count = stationBlocks.length;
          if (
            !window.confirm(
              `Move the contents of ${mapCount} on ${station.name} ${formatShift(shift)}?\n\nLater imports and images for ${
                count === 1 ? 'this paddock' : `these ${count} paddocks`
              } get the same correction. Paddock boundaries stay where they are.`
            )
          ) {
            return;
          }
          setApplying(true);
          void applyStationAlignment({
            station,
            shift,
          })
            .then(() => {
              const stack = shiftedImages.current.get(station.id) ?? [];
              shiftedImages.current.set(station.id, [...stack, trace.images.map((image) => image.id)]);
              trace.shiftAllImages(shift);
              resetPasses();
            })
            .catch((err) => {
              window.alert(err instanceof Error ? err.message : 'Could not save the station alignment.');
              setApplying(false);
            });
        }}
      />
    </div>
  );
}
