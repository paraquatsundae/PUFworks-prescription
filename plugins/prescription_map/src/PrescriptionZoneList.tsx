import { AreaZoneControls } from './AreaZoneControls';
import { SpraySetupControls } from './SpraySetupControls';
import type { PrescriptionMapDoc, PrescriptionZone } from './prescriptionMapTypes';
import {
  DEFAULT_PRODUCT_UNIT,
  DEFAULT_RATE_UNIT,
  PRODUCT_AMOUNT_UNITS,
  RATE_UNIT_OPTIONS,
  productUnitFromRateUnit,
  type ProductAmountUnit,
} from './prescriptionUnits';

type Props = {
  draft: PrescriptionMapDoc;
  canEdit: boolean;
  selectedZoneIds: Set<string>;
  saving: boolean;
  dirty: boolean;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onUpdateZone: (id: string, patch: Partial<PrescriptionZone>) => void;
  onMergeSelected: () => void;
  onApplyAreaBreaks: (breaks: number[]) => void;
  onDropSmallPatches: (minAreaM2: number) => void;
  onRemoveSelected: () => void;
  saveDisabled: boolean;
  onSave: () => void;
  onUpdateDraft: <K extends keyof PrescriptionMapDoc>(key: K, value: PrescriptionMapDoc[K]) => void;
  onUpdateDraftFields: (patch: Partial<PrescriptionMapDoc>) => void;
  shapeEditId?: string | null;
  onEditShape?: (id: string | null) => void;
};

export function PrescriptionZoneList({
  draft,
  canEdit,
  selectedZoneIds,
  saving,
  dirty,
  onToggle,
  onSelectAll,
  onUpdateZone,
  onMergeSelected,
  onApplyAreaBreaks,
  onDropSmallPatches,
  onRemoveSelected,
  saveDisabled,
  onSave,
  onUpdateDraft,
  onUpdateDraftFields,
  shapeEditId = null,
  onEditShape,
}: Props) {
  const selectableIds = draft.zones.filter((zone) => !zone.isPaddockBase).map((zone) => zone.id);
  const allSelectableSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedZoneIds.has(id));
  const denseOutlines = draft.zones.length > 80;
  const mergeCount = draft.zones.filter(
    (zone) => selectedZoneIds.has(zone.id) && !zone.isPaddockBase
  ).length;
  const shapeTarget = draft.zones.find(
    (zone) => selectedZoneIds.size === 1 && selectedZoneIds.has(zone.id) && !zone.isPaddockBase
  );
  return (
    <>
      <input
        className="w-full rounded-lg border px-2 py-1.5 text-sm font-semibold"
        value={draft.name}
        disabled={!canEdit}
        onChange={(e) => onUpdateDraft('name', e.target.value)}
      />
      <input
        className="w-full rounded-lg border px-2 py-1.5 text-sm"
        placeholder="Product (e.g. Urea)"
        value={draft.productLabel}
        disabled={!canEdit}
        onChange={(e) => onUpdateDraft('productLabel', e.target.value)}
      />
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs text-slate-500">Rate (per ha)</label>
          <select
            className="w-full rounded-lg border px-2 py-1.5 text-sm"
            value={
              RATE_UNIT_OPTIONS.some((o) => o.value === draft.rateUnit)
                ? draft.rateUnit
                : '__custom__'
            }
            disabled={!canEdit}
            onChange={(e) => {
              const v = e.target.value;
              if (v === '__custom__') return;
              onUpdateDraftFields({
                rateUnit: v,
                productUnit: productUnitFromRateUnit(v),
              });
            }}
          >
            {RATE_UNIT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.value}
              </option>
            ))}
            <option value="__custom__">Custom…</option>
          </select>
        </div>
        <div>
          <label className="text-xs text-slate-500">Total product unit</label>
          <select
            className="w-full rounded-lg border px-2 py-1.5 text-sm"
            value={draft.productUnit ?? DEFAULT_PRODUCT_UNIT}
            disabled={!canEdit}
            onChange={(e) =>
              onUpdateDraft('productUnit', e.target.value as ProductAmountUnit)
            }
          >
            {PRODUCT_AMOUNT_UNITS.map((u) => (
              <option key={u} value={u}>
                {u === 't' ? 't (tonnes)' : u}
              </option>
            ))}
          </select>
        </div>
      </div>
      {!RATE_UNIT_OPTIONS.some((o) => o.value === draft.rateUnit) && (
        <input
          className="w-full rounded-lg border px-2 py-1.5 text-sm"
          placeholder={DEFAULT_RATE_UNIT}
          value={draft.rateUnit}
          disabled={!canEdit}
          onChange={(e) => onUpdateDraft('rateUnit', e.target.value)}
        />
      )}
      <p className="text-xs text-slate-500">
        Rates are per hectare; totals use the product unit (L, kg, or t). kg↔t converts
        automatically; L stays separate from mass.
      </p>
      <SpraySetupControls
        draft={draft}
        disabled={!canEdit}
        onChange={onUpdateDraftFields}
      />
      {canEdit && selectableIds.length >= 1 && (
        <AreaZoneControls
          zones={draft.zones}
          selectedIds={selectedZoneIds}
          disabled={false}
          onApply={onApplyAreaBreaks}
          onDropSmaller={onDropSmallPatches}
        />
      )}
      {denseOutlines ? (
        <p className="text-sm text-slate-700 bg-slate-50 border rounded-lg px-3 py-2">
          {draft.zones.length} outlines loaded on the map.
        </p>
      ) : (
      <ul className="max-h-72 overflow-y-auto divide-y text-sm">
        {draft.zones.map((z) => (
          <li key={z.id} className="py-2 flex gap-2 items-center">
            <input
              type="checkbox"
              checked={selectedZoneIds.has(z.id)}
              onChange={() => onToggle(z.id)}
              disabled={!canEdit || z.isPaddockBase}
              title={z.isPaddockBase ? 'Paddock background zone' : undefined}
            />
            <span
              className="w-3 h-3 rounded-sm border shrink-0"
              style={{
                backgroundColor: z.color?.fill ?? '#f97316',
                borderColor: z.color?.stroke ?? '#c2410c',
              }}
              aria-hidden
            />
            <span className="font-medium min-w-[4.5rem]">{z.label}</span>
            {draft.kind === 'prescription' ? (
              <input
                type="number"
                step="any"
                className="w-24 rounded border px-1.5 py-1 text-xs"
                placeholder="Rate"
                value={z.rate ?? ''}
                disabled={!canEdit}
                onChange={(e) => {
                  const v = e.target.value === '' ? null : Number(e.target.value);
                  onUpdateZone(z.id, { rate: Number.isFinite(v as number) ? v : null });
                }}
              />
            ) : (
              <input
                type="number"
                step="any"
                className="w-24 rounded border px-1.5 py-1 text-xs"
                placeholder="Value"
                value={z.value ?? ''}
                disabled={!canEdit}
                onChange={(e) => {
                  const v = e.target.value === '' ? null : Number(e.target.value);
                  onUpdateZone(z.id, { value: Number.isFinite(v as number) ? v : null });
                }}
              />
            )}
            <span className="text-xs text-slate-500 truncate">
              {z.isPaddockBase
                ? 'Paddock'
                : z.geojson.type === 'MultiPolygon' && z.geojson.coordinates.length > 1
                  ? `${z.geojson.coordinates.length.toLocaleString('en-AU')} patches`
                  : ''}
            </span>
          </li>
        ))}
      </ul>
      )}
      {canEdit && (
        <div className="flex flex-wrap gap-2 pt-2">
          <button
            type="button"
            disabled={selectableIds.length === 0}
            onClick={onSelectAll}
            className="text-xs font-semibold text-slate-800 disabled:opacity-40"
          >
            {allSelectableSelected ? 'Clear selection' : 'Select all'}
          </button>
          {onEditShape && (
            <button
              type="button"
              disabled={!shapeTarget && !shapeEditId}
              onClick={() => onEditShape(shapeEditId ? null : shapeTarget?.id ?? null)}
              className="text-xs font-semibold text-slate-800 disabled:opacity-40"
            >
              {shapeEditId ? 'Done editing points' : 'Edit points'}
            </button>
          )}
          <button
            type="button"
            disabled={mergeCount < 2}
            onClick={onMergeSelected}
            className="text-xs font-semibold text-slate-800 disabled:opacity-40"
          >
            Merge zones
          </button>
          <button
            type="button"
            disabled={selectedZoneIds.size === 0}
            onClick={onRemoveSelected}
            className="text-xs text-red-600 disabled:opacity-40"
          >
            Remove selected
          </button>
          <button
            type="button"
            disabled={saveDisabled || saving}
            onClick={onSave}
            className="ml-auto px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-semibold disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save to Rx_maps'}
          </button>
        </div>
      )}
      {shapeEditId && (
        <p className="text-xs text-slate-500">
          Drag a point to move it, drag a white point to add one, and press Delete to remove the
          selected point. This does not change the paddock boundary.
        </p>
      )}
    </>
  );
}