import { useEffect, useState } from 'react';
import { resolvedBlanketRate, resolvedMinZoneAreaM2 } from './prescriptionSprayZones';
import type { PrescriptionMapDoc } from './prescriptionMapTypes';

export function SpraySetupControls({
  draft,
  disabled,
  onChange,
}: {
  draft: PrescriptionMapDoc;
  disabled: boolean;
  onChange: (patch: Partial<PrescriptionMapDoc>) => void;
}) {
  const savedMin = resolvedMinZoneAreaM2(draft);
  const savedBlanket = resolvedBlanketRate(draft);
  const [minText, setMinText] = useState(savedMin != null ? String(savedMin) : '');
  const [blanketText, setBlanketText] = useState(savedBlanket != null ? String(savedBlanket) : '');

  useEffect(() => {
    setMinText(savedMin != null ? String(savedMin) : '');
  }, [savedMin, draft.id]);

  useEffect(() => {
    setBlanketText(savedBlanket != null ? String(savedBlanket) : '');
  }, [savedBlanket, draft.id]);

  const commitMin = () => {
    const trimmed = minText.trim();
    if (!trimmed) {
      onChange({ minZoneAreaM2: null });
      return;
    }
    const value = Number(trimmed);
    onChange({ minZoneAreaM2: Number.isFinite(value) && value > 0 ? value : null });
  };

  const commitBlanket = () => {
    const trimmed = blanketText.trim();
    if (!trimmed) {
      onChange({ blanketRate: null });
      return;
    }
    const value = Number(trimmed);
    onChange({
      blanketRate: Number.isFinite(value) ? value : null,
    });
  };

  if (draft.kind !== 'prescription') return null;

  return (
    <div className="space-y-2 rounded-lg border px-2 py-2">
      <label className="text-xs text-slate-600 flex items-center gap-2">
        Minimum zone size
        <input
          type="number"
          min={0}
          step="any"
          className="w-20 rounded border px-1.5 py-1"
          placeholder="m²"
          value={minText}
          disabled={disabled}
          onChange={(e) => setMinText(e.target.value)}
          onBlur={commitMin}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="text-slate-500">m²</span>
      </label>
      <p className="text-xs text-slate-500">
        Each outline grows until it covers this area, so a tiny detection becomes a spray patch the
        boom can hit.
      </p>
      <label className="text-xs text-slate-600 flex items-center gap-2">
        Paddock base rate
        <input
          type="number"
          step="any"
          className="w-20 rounded border px-1.5 py-1"
          placeholder="None"
          value={blanketText}
          disabled={disabled}
          onChange={(e) => setBlanketText(e.target.value)}
          onBlur={commitBlanket}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="text-slate-500">{draft.rateUnit}</span>
      </label>
      <p className="text-xs text-slate-500">
        Leave the base rate blank for spot spray only. Set a rate to spray the rest of the paddock,
        and use the zone rates as a boost on the patches.
      </p>
    </div>
  );
}
