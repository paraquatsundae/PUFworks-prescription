import { useCallback, useEffect, useRef, useState } from 'react';
import * as turf from '@turf/turf';
import type { OrchardBlock } from '../../../src/lib/mapStoreTypes';
import { asFeature } from '../../../src/lib/paddockExclusions';
import { zonesAfterAreaBreaks, zonesWithoutSmallPatches } from './areaZoneBreaks';
import { partCount } from './mergePatches';
import {
  canSavePrescription,
  draftAfterCompare,
  draftAfterCopy,
  draftAfterImport,
  exportZipFilename,
  savedRxZipFilename,
  suggestedRxSaveName,
  zonesAfterColorZones,
  zonesAfterDraw,
  zonesAfterMerge,
  zonesAfterRemove,
} from './prescriptionMapDraft';
import {
  emptyPrescriptionMap,
  savePrescriptionMap,
  savePrescriptionMaps,
  deletePrescriptionMap,
} from './prescriptionMapFirestore';
import { boundaryClipper } from './mapContentCorrection';
import { formatCount, tooManyZones, tooManyZonesMessage } from './zoneLimit';
import { reconcilePrescriptionZones } from './prescriptionMapGeometry';
import { deleteTraceOverlayFile } from './traceReferenceSave';
import { readImportLayers } from './prescriptionMapImport';
import { buildPrescriptionShapefileZip, downloadBlob } from './prescriptionMapExport';
import { RX_MAPS_FOLDER } from './prescriptionMapNaming';
import type { PrescriptionMapDoc, PrescriptionZone } from './prescriptionMapTypes';
import { shiftPolygon } from './gpsAlign';
import { stationShiftForPaddock } from '../../../src/lib/rtkStation';
import { useRtkStationStore } from '../../../src/lib/rtkStationStore';
import type { ZoneColor } from './prescriptionZoneColors';

export type ColoredZoneGeometry = {
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  color: ZoneColor;
};
import type { usePrescriptionMapSession } from './usePrescriptionMapSession';

type Session = ReturnType<typeof usePrescriptionMapSession>;

function paddockNameForGeometry(
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon | undefined,
  blocks: OrchardBlock[],
  currentPaddockId: string
): string | null {
  if (!geom) return null;
  try {
    const centre = turf.centroid({ type: 'Feature', properties: {}, geometry: geom });
    for (const block of blocks) {
      if (block.id === currentPaddockId) continue;
      const feature = asFeature(block.geojson);
      if (feature && turf.booleanPointInPolygon(centre, feature)) return block.name;
    }
  } catch {
    return null;
  }
  return null;
}

export function usePrescriptionMapCommands(
  session: Session,
  args: {
    farmId: string | undefined;
    canEdit: boolean;
    maps: PrescriptionMapDoc[];
    blocks: OrchardBlock[];
  }
) {
  const { farmId, canEdit, maps, blocks } = args;
  const {
    draft,
    paddockId,
    paddockBlock,
    selectedMapId,
    selectedZoneIds,
    setSelectedMapId,
    setDraft,
    setSelectedZoneIds,
    setDirty,
    setSaving,
    saving,
    hydrateDraft,
    replaceDraft,
  } = session;

  useEffect(() => {
    setCompareOpen(false);
  }, [farmId]);

  const [importing, setImporting] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareAId, setCompareAId] = useState('');
  const [compareBId, setCompareBId] = useState('');
  const [compareHigh, setCompareHigh] = useState('0.7');
  const [compareLow, setCompareLow] = useState('2');
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);

  const paddockName =
    paddockBlock?.name ?? blocks.find((b) => b.id === draft?.paddockId)?.name ?? '';
  const suggestedSaveName = draft ? suggestedRxSaveName(draft, paddockName) : '';
  const canSaveRx = canSavePrescription({
    draft,
    farmId,
    canEdit,
    paddockReady: Boolean(paddockBlock),
  });

  const colorUndoIds = useRef<string[]>([]);
  const [canUndoColorZones, setCanUndoColorZones] = useState(false);

  const addColorZones = useCallback(
    (items: ColoredZoneGeometry[]) => {
      if (!draft || items.length === 0) return;
      if (draft.kind === 'prescription' && !paddockBlock) {
        window.alert('Select a paddock before creating zones from the trace image.');
        return;
      }
      const before = new Set(draft.zones.map((zone) => zone.id));
      const zones = zonesAfterColorZones(draft, paddockBlock?.geojson ?? null, items);
      const created = zones.filter((zone) => !before.has(zone.id)).map((zone) => zone.id);
      if (created.length === 0) {
        const other = paddockBlock
          ? paddockNameForGeometry(items[0]?.geom, blocks, paddockBlock.id)
          : null;
        window.alert(
          other
            ? `The colour zones sit on ${other}, outside this paddock. Choose ${other}, then create the zones again.`
            : 'The colour zones sit outside this paddock. Move the image onto the paddock, then create the zones again.'
        );
        return;
      }
      setDraft((prev) => (prev ? { ...prev, zones } : prev));
      colorUndoIds.current = created;
      setCanUndoColorZones(true);
      setDirty(true);
    },
    [blocks, draft, paddockBlock, setDraft, setDirty]
  );

  const undoColorZones = useCallback(() => {
    const ids = new Set(colorUndoIds.current);
    if (ids.size === 0) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const remaining = prev.zones.filter((zone) => zone.isPaddockBase || !ids.has(zone.id));
      return {
        ...prev,
        zones:
          prev.kind === 'prescription' && paddockBlock && !prev.spot
            ? reconcilePrescriptionZones(remaining, paddockBlock.geojson)
            : remaining,
      };
    });
    colorUndoIds.current = [];
    setCanUndoColorZones(false);
    setDirty(true);
  }, [paddockBlock, setDraft, setDirty]);

  const applyDrawnGeometry = useCallback(
    (geo: GeoJSON.Polygon | GeoJSON.MultiPolygon) => {
      if (!paddockBlock) return;
      setDraft((prev) =>
        prev ? { ...prev, zones: zonesAfterDraw(prev, paddockBlock.geojson, geo) } : prev
      );
      setDirty(true);
    },
    [paddockBlock, setDraft, setDirty]
  );

  const replaceZoneGeometry = useCallback(
    (id: string, geojson: GeoJSON.Polygon | GeoJSON.MultiPolygon) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const zones = prev.zones.map((zone) => (zone.id === id ? { ...zone, geojson } : zone));
        return {
          ...prev,
          zones:
            prev.kind === 'prescription' && paddockBlock && !prev.spot
              ? reconcilePrescriptionZones(zones, paddockBlock.geojson)
              : zones,
        };
      });
      setDirty(true);
    },
    [paddockBlock, setDraft, setDirty]
  );

  const updateZone = (id: string, patch: Partial<PrescriptionZone>) => {
    if (!draft) return;
    const target = draft.zones.find((zone) => zone.id === id);
    replaceDraft({
      ...draft,
      blanketRate:
        target?.isPaddockBase && 'rate' in patch ? (patch.rate ?? null) : draft.blanketRate,
      zones: draft.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)),
    });
  };

  const updateDraftField = <K extends keyof PrescriptionMapDoc>(
    key: K,
    value: PrescriptionMapDoc[K]
  ) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setDirty(true);
  };

  const updateDraftFields = (patch: Partial<PrescriptionMapDoc>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const mergeSelectedZones = () => {
    if (!draft || selectedZoneIds.size < 2 || !paddockBlock) return;
    replaceDraft({
      ...draft,
      zones: zonesAfterMerge(draft, selectedZoneIds, paddockBlock.geojson),
    });
    setSelectedZoneIds(new Set());
  };

  const applyPatchEdit = (nextZones: PrescriptionZone[]) => {
    if (!draft) return;
    const patchHeavy = nextZones.some((zone) => partCount(zone.geojson) > 20);
    replaceDraft({
      ...draft,
      zones:
        draft.kind === 'prescription' && !draft.spot && !patchHeavy && paddockBlock
          ? reconcilePrescriptionZones(nextZones, paddockBlock.geojson)
          : nextZones,
    });
    setSelectedZoneIds(new Set());
  };

  const applyAreaBreaks = (breaks: number[]) => {
    if (!draft || !canEdit) return;
    applyPatchEdit(zonesAfterAreaBreaks(draft.zones, breaks, selectedZoneIds));
  };

  const dropSmallPatchesFromZones = (minAreaM2: number) => {
    if (!draft || !canEdit || !(minAreaM2 > 0)) return;
    applyPatchEdit(zonesWithoutSmallPatches(draft.zones, minAreaM2, selectedZoneIds));
  };

  const removeSelectedZones = () => {
    if (!draft || selectedZoneIds.size === 0 || !paddockBlock) return;
    replaceDraft({
      ...draft,
      zones: zonesAfterRemove(draft, selectedZoneIds, paddockBlock.geojson),
    });
    setSelectedZoneIds(new Set());
  };

  const openSaveDialog = () => {
    if (!canSaveRx) {
      window.alert('Choose a paddock, set a product name, and draw zones before saving.');
      return;
    }
    setSaveError(null);
    setSaveDialogOpen(true);
  };

  const confirmSaveRxMap = async (name: string) => {
    if (!farmId || !draft || !canEdit) return;
    setSaving(true);
    setSaveError(null);
    try {
      const zones =
        draft.kind === 'prescription' && paddockBlock && !draft.spot
          ? reconcilePrescriptionZones(draft.zones, paddockBlock.geojson)
          : draft.zones;
      const saved = await savePrescriptionMap(farmId, {
        ...draft,
        name,
        folder: RX_MAPS_FOLDER,
        paddockId: paddockId ?? draft.paddockId ?? null,
        zones,
      });
      hydrateDraft(saved);
      setSaveDialogOpen(false);
      if (saved.kind === 'prescription') {
        const blob = await buildPrescriptionShapefileZip(saved, {
          paddockGeo: paddockBlock?.geojson,
        });
        downloadBlob(blob, savedRxZipFilename(name));
      }
    } catch (err) {
      console.error('[prescription_map] save failed', err);
      setSaveError(
        err instanceof Error ? err.message : 'Save failed — check you are signed in and can edit.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRxMap = async (map: PrescriptionMapDoc) => {
    if (!farmId || !canEdit) return;
    if (!window.confirm(`Delete "${map.name}" from ${RX_MAPS_FOLDER}?`)) return;
    setDeleteBusyId(map.id);
    try {
      await deletePrescriptionMap(farmId, map.id);
      await deleteTraceOverlayFile(map.traceOverlay?.storagePath);
      if (selectedMapId === map.id) {
        setSelectedMapId(null);
        setDraft(null);
      }
    } catch (err) {
      console.error(err);
      window.alert('Delete failed.');
    } finally {
      setDeleteBusyId(null);
    }
  };

  const createMap = async (kind: PrescriptionMapDoc['kind']) => {
    if (!farmId || !canEdit) return;
    const pad = paddockId ?? draft?.paddockId ?? null;
    const block = pad ? blocks.find((b) => b.id === pad) : null;
    const zones =
      kind === 'prescription' && block ? reconcilePrescriptionZones([], block.geojson) : [];
    const map = emptyPrescriptionMap({
      name: kind === 'reference' ? 'Reference layer' : 'New prescription map',
      folder: kind === 'prescription' ? RX_MAPS_FOLDER : null,
      paddockId: pad,
      kind,
      zones,
    });
    try {
      hydrateDraft(await savePrescriptionMap(farmId, map));
    } catch (err) {
      console.error('[prescription_map] create failed', err);
      window.alert(
        err instanceof Error ? err.message : 'Could not create map — check sign-in and permissions.'
      );
    }
  };

  const handleImport = async (files: File[]) => {
    if (!draft || !canEdit || !farmId) return;
    if (!paddockBlock) {
      window.alert('Select a paddock before importing.');
      return;
    }
    setImporting(true);
    try {
      const stationStore = useRtkStationStore.getState();
      const stations = stationStore.stations.length > 0 ? stationStore.stations : await stationStore.loadStations();
      const stationShift = stationShiftForPaddock(paddockBlock, stations);
      const clipper = boundaryClipper(paddockBlock.geojson);
      const layers = await readImportLayers(files, {
        fitOutline: (shape) => clipper?.clip(stationShift ? shiftPolygon(shape, stationShift) : shape) ?? null,
      });
      const problems = layers.flatMap((layer) => (layer.problem ? [layer.problem] : []));
      const usable = layers.filter((layer) => !layer.problem && layer.zones.length > 0);
      if (usable.length === 0) {
        if (problems.length > 1 && problems.every((text) => text.startsWith('None of the outlines'))) {
          throw new Error(
            'None of those shapefile outlines overlap the selected paddock. Choose the matching paddock, then import again.'
          );
        }
        throw new Error(problems.join('\n\n') || 'No zone polygons found in that file.');
      }
      const parsed = usable[0];
      if (parsed.outlines) {
        const saved = await savePrescriptionMaps(
          usable.map((layer) =>
            emptyPrescriptionMap({
              name: layer.name,
              kind: 'reference',
              paddockId: paddockId ?? paddockBlock.id,
              zones: layer.zones,
            })
          )
        );
        hydrateDraft(saved[0]);
        const describe = (i: number) => {
          const merged = usable[i].mergedShapes;
          if (!merged) return `${formatCount(saved[i].zones.length)} shapes`;
          return `${formatCount(merged)} shapes merged into one zone of ${formatCount(partCount(saved[i].zones[0].geojson))} patches`;
        };
        const summary =
          saved.length > 1
            ? `Imported ${saved.length} separate reference layers:\n${saved
                .map((map, i) => `${map.name} (${describe(i)})`)
                .join('\n')}\n\nSwitch between them with Open map.`
            : '';
        const message = [summary, ...problems].filter(Boolean).join('\n\n');
        if (message) window.alert(message);
        return;
      }
      const importedZones = stationShift
        ? parsed.zones.map((zone) => ({ ...zone, geojson: shiftPolygon(zone.geojson, stationShift) }))
        : parsed.zones;
      if (tooManyZones(draft.zones.length + importedZones.length)) {
        throw new Error(tooManyZonesMessage(draft.name, draft.zones.length + importedZones.length));
      }
      const next = draftAfterImport(draft, { ...parsed, zones: importedZones }, paddockBlock.geojson);
      const importedKept = next.zones.some((zone) => !zone.isPaddockBase);
      if (draft.kind === 'prescription' && !importedKept) {
        throw new Error(
          'None of those shapefile zones overlap the selected paddock. Choose the matching paddock, then import again.'
        );
      }
      const saved = await savePrescriptionMap(farmId, {
        ...next,
        paddockId: paddockId ?? next.paddockId ?? null,
        folder: next.kind === 'prescription' ? RX_MAPS_FOLDER : next.folder ?? null,
      });
      hydrateDraft(saved);
    } catch (err) {
      console.error(err);
      window.alert(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const copyFromExisting = (sourceId: string) => {
    const source = maps.find((m) => m.id === sourceId);
    if (!source || !draft || !paddockBlock) return;
    replaceDraft(draftAfterCopy(draft, source, paddockBlock.geojson));
  };

  const exportShapefile = async () => {
    if (!draft) return;
    if (draft.zones.length === 0) {
      window.alert('Add at least one zone before export.');
      return;
    }
    const blob = await buildPrescriptionShapefileZip(draft, {
      paddockGeo: paddockBlock?.geojson,
    });
    downloadBlob(blob, exportZipFilename(draft.name));
  };

  const runCompare = () => {
    if (!draft || !canEdit || !paddockBlock) return;
    const mapA = maps.find((m) => m.id === compareAId);
    const mapB = maps.find((m) => m.id === compareBId);
    const high = Number(compareHigh);
    const low = Number(compareLow);
    if (!mapA || !mapB || !Number.isFinite(high) || !Number.isFinite(low)) return;
    const next = draftAfterCompare(draft, mapA, mapB, high, low, paddockBlock.geojson);
    if (!next) {
      window.alert('No overlapping areas matched those thresholds.');
      return;
    }
    replaceDraft(next);
    setCompareOpen(false);
  };

  return {
    importing,
    compareOpen,
    setCompareOpen,
    compareAId,
    setCompareAId,
    compareBId,
    setCompareBId,
    compareHigh,
    setCompareHigh,
    compareLow,
    setCompareLow,
    saveDialogOpen,
    setSaveDialogOpen,
    saveError,
    deleteBusyId,
    suggestedSaveName,
    canSaveRx,
    saving,
    applyDrawnGeometry,
    addColorZones,
    undoColorZones,
    canUndoColorZones,
    updateZone,
    replaceZoneGeometry,
    updateDraftField,
    updateDraftFields,
    mergeSelectedZones,
    applyAreaBreaks,
    dropSmallPatchesFromZones,
    removeSelectedZones,
    openSaveDialog,
    confirmSaveRxMap,
    handleDeleteRxMap,
    createMap,
    handleImport,
    copyFromExisting,
    exportShapefile,
    runCompare,
  };
}
