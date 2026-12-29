import { useEffect, useMemo, useState } from 'react';
import { patchAreaM2, percentileAreaBreaks, zonePatches } from './areaZoneBreaks';
import type { PrescriptionZone } from './prescriptionMapTypes';
import { zoneColorForIndex } from './prescriptionZoneColors';

function formatArea(areaM2: number): string {
  if (areaM2 >= 100) return `${areaM2.toFixed(0)} m²`;
  if (areaM2 >= 10) return `${areaM2.toFixed(1)} m²`;
  return `${areaM2.toFixed(2)} m²`;
}

function logPos(value: number, min: number, max: number): number {
  const lo = Math.log(Math.max(min, 1e-6));
  const hi = Math.log(Math.max(max, min * 1.01));
  return ((Math.log(Math.max(value, min)) - lo) / (hi - lo)) * 100;
}

function logValue(pos: number, min: number, max: number): number {
  const lo = Math.log(Math.max(min, 1e-6));
  const hi = Math.log(Math.max(max, min * 1.01));
  return Math.exp(lo + (pos / 100) * (hi - lo));
}

export function AreaZoneControls({
  zones,
  selectedIds,
  disabled,
  onApply,
  onDropSmaller,
}: {
  zones: PrescriptionZone[];
  selectedIds: Set<string>;
  disabled: boolean;
  onApply: (breaks: number[]) => void;
  onDropSmaller: (minAreaM2: number) => void;
}) {
  const targets = useMemo(() => {
    const chosen = zones.filter((zone) => {
      if (zone.isPaddockBase) return false;
      if (selectedIds.size === 0) return true;
      return selectedIds.has(zone.id);
    });
    return chosen
      .flatMap((zone) => zonePatches(zone).map(patchAreaM2))
      .filter((area) => area > 0)
      .sort((a, b) => a - b);
  }, [zones, selectedIds]);

  const minArea = targets[0] ?? 0;
  const maxArea = targets[targets.length - 1] ?? 0;
  const [minimum, setMinimum] = useState('');
  const cutoff = Number(minimum);
  const dropCount = useMemo(
    () => (cutoff > 0 ? targets.filter((area) => area < cutoff).length : 0),
    [targets, cutoff]
  );
  const [count, setCount] = useState(3);
  const [breaks, setBreaks] = useState(() => percentileAreaBreaks(targets, 3));

  useEffect(() => {
    setBreaks(percentileAreaBreaks(targets, count));
  }, [targets, count]);

  const setZoneCount = (value: number) => {
    const next = Math.max(2, Math.min(8, Math.round(value)));
    setCount(next);
  };

  const moveBreak = (index: number, area: number) => {
    setBreaks((prev) => {
      const next = [...prev];
      const min = index === 0 ? minArea : prev[index - 1] + 0.001;
      const max = index === prev.length - 1 ? maxArea : prev[index + 1] - 0.001;
      next[index] = Math.min(max, Math.max(min, area));
      return next;
    });
  };

  if (targets.length < 2 || maxArea <= minArea) return null;

  const edges = [minArea, ...breaks, maxArea];

  return (
    <div className="space-y-2 rounded-lg border px-2 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-slate-600 flex items-center gap-2">
          Drop patches under
          <input
            type="number"
            min={0}
            step="any"
            className="w-16 rounded border px-1.5 py-1"
            value={minimum}
            disabled={disabled}
            onChange={(e) => setMinimum(e.target.value)}
          />
          m²
        </label>
        <button
          type="button"
          className="px-2 py-1.5 rounded-lg border text-xs font-semibold disabled:opacity-40"
          disabled={disabled || dropCount === 0 || dropCount === targets.length}
          onClick={() => {
            onDropSmaller(cutoff);
            setMinimum('');
          }}
        >
          {dropCount > 0 ? `Drop ${dropCount.toLocaleString('en-AU')}` : 'Drop'}
        </button>
      </div>
      <p className="text-xs text-slate-500">
        {dropCount > 0 && dropCount === targets.length
          ? 'That would remove every patch.'
          : `${targets.length.toLocaleString('en-AU')} patches, ${formatArea(minArea)} to ${formatArea(maxArea)}.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-slate-600 flex items-center gap-2">
          Area zones
          <input
            type="number"
            min={2}
            max={8}
            className="w-14 rounded border px-1.5 py-1"
            value={count}
            onChange={(e) => setZoneCount(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className="px-2 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
          disabled={disabled}
          onClick={() => onApply(breaks)}
        >
          Create area zones
        </button>
      </div>
      <div className="relative h-8 rounded-lg border bg-slate-100">
        {breaks.map((area, index) => (
          <button
            key={index}
            type="button"
            aria-label={`Area break ${index + 1}`}
            className="absolute top-0 h-full w-4 -translate-x-1/2 cursor-ew-resize touch-none"
            style={{ left: `${logPos(area, minArea, maxArea)}%` }}
            onPointerDown={(event) => {
              event.preventDefault();
              const track = event.currentTarget.parentElement;
              if (!track) return;
              const move = (ev: PointerEvent) => {
                const rect = track.getBoundingClientRect();
                if (rect.width <= 0) return;
                moveBreak(index, logValue(((ev.clientX - rect.left) / rect.width) * 100, minArea, maxArea));
              };
              const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          >
            <span className="mx-auto block h-full w-1 rounded bg-slate-900" />
          </button>
        ))}
      </div>
      <div className="flex gap-1">
        {edges.slice(0, -1).map((start, index) => {
          const end = edges[index + 1];
          return (
            <span
              key={`${start}-${end}`}
              className="h-2 flex-1 rounded-sm"
              style={{ background: zoneColorForIndex(index).fill }}
              title={`${formatArea(start)} to ${formatArea(end)}`}
            />
          );
        })}
      </div>
      <p className="text-xs text-slate-500">
        Drag the breaks on the area bar. Every outline between two breaks becomes one rate zone, so
        small patches share a zone and large patches share a zone.
      </p>
    </div>
  );
}
