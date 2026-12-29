import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrchardBlock } from '../../../src/lib/mapStoreTypes';
import { zonesAfterAreaBreaks } from './areaZoneBreaks';
import {
  canSavePrescription,
  draftAfterCompare,
  draftAfterCopy,
  draftAfterImport,
  exportZipFilename,
  savedRxZipFilename,
  suggestedRxSaveName,
  zonesAfterDraw,
  zonesAfterMerge,
  zonesAfterRemove,
} from './prescriptionMapDraft';
import {
  emptyPrescriptionMap,
  savePrescriptionMap,
  deletePrescriptionMap,
} from './prescriptionMapFirestore';
import { isDetectionPolygonSet } from '../../../src/lib/detectionPolygons';
import {
  addHueZonesToMap,
  clipGeometryToPaddock,
  reconcilePrescriptionZones,
} from './prescriptionMapGeometry';
import { deleteTraceOverlayFile } from './traceReferenceSave';
import { readImportFile } from './prescriptionMapImport';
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
      if (!paddockBlock || !draft || items.length === 0) return;
      const before = new Set(draft.zones.map((zone) => zone.id));
      let zones = draft.zones;
      if (items.length > 1) {
        zones = addHueZonesToMap(
          zones,
          paddockBlock.geojson,
          items,
          draft.kind === 'prescription' ? 'prescription' : 'reference'
        );
      } else {
        for (const item of items) {
          zones = zonesAfterDraw({ ...draft, zones }, paddockBlock.geojson, item.geom, item.color);
        }
      }
      const created = zones.filter((zone) => !before.has(zone.id)).map((zone) => zone.id);
      setDraft({ ...draft, zones });
      colorUndoIds.current = created;
      setCanUndoColorZones(created.length > 0);
      setDirty(true);
    },
    [draft, paddockBlock, setDraft, setDirty]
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

  const applyAreaBreaks = (breaks: number[]) => {
    if (!draft || !canEdit) return;
    const nextZones = zonesAfterAreaBreaks(
      draft.zones,
      breaks,
      selectedZoneIds.size > 0 ? selectedZoneIds : undefined
    );
    const patchHeavy = nextZones.some((zone) => {
      if (zone.geojson.type === 'Polygon') return false;
      return zone.geojson.coordinates.length > 20;
    });
    replaceDraft({
      ...draft,
      zones:
        draft.kind === 'prescription' && !draft.spot && !patchHeavy && paddockBlock
          ? reconcilePrescriptionZones(nextZones, paddockBlock.geojson)
          : nextZones,
    });
    setSelectedZoneIds(new Set());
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
      const parsed = await readImportFile(files);
      if (parsed.zones.length === 0) {
        throw new Error('No zone polygons found in that file.');
      }
      const stationStore = useRtkStationStore.getState();
      const stations = stationStore.stations.length > 0 ? stationStore.stations : await stationStore.loadStations();
      const stationShift = stationShiftForPaddock(paddockBlock, stations);
      const importedZones = stationShift
        ? parsed.zones.map((zone) => ({ ...zone, geojson: shiftPolygon(zone.geojson, stationShift) }))
        : parsed.zones;
      if (isDetectionPolygonSet(importedZones.map((zone) => zone.geojson))) {
        const kept = importedZones.flatMap((zone) => {
          const clipped = clipGeometryToPaddock(zone.geojson, paddockBlock.geojson, 0);
          return clipped ? [{ ...zone, geojson: clipped }] : [];
        });
        if (kept.length === 0) {
          throw new Error(
            'None of those shapefile outlines overlap the selected paddock. Choose the matching paddock, then import again.'
          );
        }
        const sourceName = files[0]?.name.replace(/\.[^.]+$/, '') || 'Detection outlines';
        const saved = await savePrescriptionMap(
          farmId,
          emptyPrescriptionMap({
            name: sourceName,
            kind: 'reference',
            paddockId: paddockId ?? paddockBlock.id,
            zones: kept,
          })
        );
        hydrateDraft(saved);
        return;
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
