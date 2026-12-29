import {
  APPROACH_HEADINGS,
  averagePassShift,
  formatGpsPoint,
  formatShift,
  headingLabel,
  metresBetween,
  passCorrection,
  shiftDistanceM,
  shiftPoint,
  shiftTooLarge,
  shiftTooLargeMessage,
  type GpsPass,
  type GpsPoint,
  type GpsShift,
} from './gpsAlign';

type Props = {
  active: boolean;
  picking: boolean;
  mapPoint: GpsPoint | null;
  passes: GpsPass[];
  headingText: string;
  latText: string;
  lonText: string;
  shift: GpsShift;
  applying: boolean;
  dragAdjust: boolean;
  error: string | null;
  canStart: boolean;
  cancelLabel?: string;
  onStart: () => void;
  onCancel: () => void;
  onHeadingText: (value: string) => void;
  onLatText: (value: string) => void;
  onLonText: (value: string) => void;
  onAddPass: () => void;
  onRemovePass: (id: string) => void;
  onPickAgain: () => void;
  onCancelPick: () => void;
  onDragAdjust: (on: boolean) => void;
  onNudge: (eastM: number, northM: number) => void;
  onMatch: () => void;
  onApply: () => void;
};

export function GpsAlignControls({
  active,
  picking,
  mapPoint,
  passes,
  headingText,
  latText,
  lonText,
  shift,
  applying,
  dragAdjust,
  error,
  canStart,
  cancelLabel = 'Cancel',
  onStart,
  onCancel,
  onHeadingText,
  onLatText,
  onLonText,
  onAddPass,
  onRemovePass,
  onPickAgain,
  onCancelPick,
  onDragAdjust,
  onNudge,
  onMatch,
  onApply,
}: Props) {
  if (!active) {
    return (
      <button
        type="button"
        disabled={!canStart}
        onClick={onStart}
        className="px-3 py-2 rounded-lg border text-sm font-medium disabled:opacity-40"
      >
        Align to sprayer GPS
      </button>
    );
  }

  const average = mapPoint ? averagePassShift(mapPoint, passes) : null;
  const averagePoint = mapPoint && average ? shiftPoint(mapPoint, average) : null;
  const remaining =
    mapPoint && averagePoint
      ? shiftDistanceM(metresBetween(shiftPoint(mapPoint, shift), averagePoint))
      : null;
  const covered = new Set(passes.map((pass) => headingLabel(pass.headingDeg)));

  return (
    <div className="rounded-lg border bg-white px-3 py-3 space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium text-slate-800 mr-auto">Align to sprayer GPS</p>
        <button type="button" onClick={onCancel} className="px-2 py-1 rounded border text-xs">
          {cancelLabel}
        </button>
      </div>
      <ol className="list-decimal pl-5 space-y-1 text-slate-600">
        <li>Mark a known point on the ground.</li>
        <li>Click that same point on the map.</li>
        <li>Pass over the mark, note the approach heading, and enter the GPS reading.</li>
        <li>Repeat from other headings, then apply the average correction to the map contents on this RTK station. Paddock boundaries stay fixed.</li>
      </ol>

      <div className="rounded-md bg-slate-50 px-2 py-2 space-y-1">
        <p>
          Map point:{' '}
          <span className="font-medium text-slate-800">
            {mapPoint ? formatGpsPoint(mapPoint) : picking ? 'Click the marked point on the map' : 'Not set'}
          </span>
        </p>
        {mapPoint && !picking && (
          <button type="button" onClick={onPickAgain} className="text-xs text-slate-600 underline">
            Click the map point again
          </button>
        )}
        {mapPoint && picking && (
          <p className="text-xs text-slate-600">
            The map is back in its original position. Click the marker again, or{' '}
            <button type="button" onClick={onCancelPick} className="underline">
              keep the current point
            </button>
            .
          </p>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-xs text-slate-600">Approach heading</p>
        <div className="flex flex-wrap gap-1">
          {APPROACH_HEADINGS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => onHeadingText(item.label)}
              className={`px-2 py-1 rounded border text-xs ${
                headingText.trim().toUpperCase() === item.label
                  ? 'bg-slate-900 text-white'
                  : covered.has(item.label)
                    ? 'bg-sky-50 border-sky-300'
                    : ''
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="text-xs text-slate-600 block">
          Heading degrees
          <input
            className="mt-1 w-28 rounded border px-2 py-1.5 text-sm"
            value={headingText}
            placeholder="N or 0"
            onChange={(e) => onHeadingText(e.target.value)}
          />
        </label>
      </div>

      <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
        <label className="text-xs text-slate-600">
          Sprayer latitude
          <input
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={latText}
            placeholder="-33.92491234"
            onChange={(e) => onLatText(e.target.value)}
          />
        </label>
        <label className="text-xs text-slate-600">
          Sprayer longitude
          <input
            className="mt-1 w-full rounded border px-2 py-1.5 text-sm"
            value={lonText}
            placeholder="115.07561234"
            onChange={(e) => onLonText(e.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={onAddPass}
          className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-semibold"
        >
          Add pass
        </button>
      </div>
      <p className="text-xs text-slate-500">
        Drive or fly over the mark from that heading, then add the GPS reading. Opposite headings
        help cancel antenna and boom offset. Paste a pair into either box if needed.
      </p>

      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-2 py-2 text-red-800">
          {error}
        </p>
      )}

      {passes.length > 0 && (
        <ul className="divide-y rounded-md border">
          {passes.map((pass, index) => {
            const correction = mapPoint ? passCorrection(mapPoint, pass) : null;
            return (
              <li key={pass.id} className="px-2 py-1.5 flex items-start gap-2 text-xs">
                <div className="mr-auto">
                  <p className="font-medium text-slate-800">
                    Pass {index + 1} · {headingLabel(pass.headingDeg)}
                  </p>
                  <p className="text-slate-600">{formatGpsPoint(pass.gps)}</p>
                  {correction && <p className="text-slate-500">{formatShift(correction)}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => onRemovePass(pass.id)}
                  className="text-slate-600 underline"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {average && (
        <div className="space-y-2">
          <p className="text-xs text-slate-600">
            Average of {passes.length} {passes.length === 1 ? 'pass' : 'passes'}: {formatShift(average)}.
            Current move: {formatShift(shift)}. The points are {remaining?.toFixed(2)} m apart.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <NudgePad onNudge={onNudge} />
            <button type="button" onClick={onMatch} className="px-2 py-1 rounded border text-xs">
              Use the average
            </button>
            <button
              type="button"
              aria-pressed={dragAdjust}
              onClick={() => onDragAdjust(!dragAdjust)}
              className={`px-2 py-1 rounded border text-xs ${dragAdjust ? 'bg-slate-900 text-white' : ''}`}
            >
              {dragAdjust ? 'Finish dragging' : 'Adjust by dragging'}
            </button>
          </div>
          <p className="text-xs text-slate-500">
            {dragAdjust
              ? 'Dragging on the map now changes the correction. Finish dragging to pan the map again.'
              : 'Dragging on the map pans the view and leaves the correction alone.'}
          </p>
          {shiftTooLarge(shift) && (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-2 py-2 text-red-800">
              {shiftTooLargeMessage(shift)}
            </p>
          )}
          <button
            type="button"
            disabled={applying || picking || shiftTooLarge(shift)}
            onClick={onApply}
            className="px-3 py-2 rounded-lg bg-orange-600 text-white text-sm font-semibold disabled:opacity-40"
          >
            {applying ? 'Saving alignment…' : 'Apply to this RTK station'}
          </button>
        </div>
      )}
    </div>
  );
}

function NudgePad({ onNudge }: { onNudge: (eastM: number, northM: number) => void }) {
  const step = 0.1;
  const big = 1;
  return (
    <div className="inline-grid grid-cols-3 gap-1">
      <span />
      <button type="button" className="px-2 py-1 rounded border text-xs" onClick={() => onNudge(0, big)}>
        N 1 m
      </button>
      <span />
      <button type="button" className="px-2 py-1 rounded border text-xs" onClick={() => onNudge(-big, 0)}>
        W 1 m
      </button>
      <div className="grid grid-cols-2 gap-1">
        <button type="button" className="px-1 py-1 rounded border text-[10px]" onClick={() => onNudge(-step, 0)}>
          W
        </button>
        <button type="button" className="px-1 py-1 rounded border text-[10px]" onClick={() => onNudge(step, 0)}>
          E
        </button>
        <button type="button" className="px-1 py-1 rounded border text-[10px]" onClick={() => onNudge(0, step)}>
          N
        </button>
        <button type="button" className="px-1 py-1 rounded border text-[10px]" onClick={() => onNudge(0, -step)}>
          S
        </button>
      </div>
      <button type="button" className="px-2 py-1 rounded border text-xs" onClick={() => onNudge(big, 0)}>
        E 1 m
      </button>
      <span />
      <button type="button" className="px-2 py-1 rounded border text-xs" onClick={() => onNudge(0, -big)}>
        S 1 m
      </button>
      <span />
    </div>
  );
}
