import { useState } from 'react';
import { Download, GitCompare, Upload } from 'lucide-react';
import type { PrescriptionMapDoc } from './prescriptionMapTypes';
import type { TraceImage } from './useTraceOverlay';

type DrawControls = {
  startDraw: () => void;
};

export type ImageCompareRequest = {
  highId: string;
  lowId: string;
  highHueMin: number;
  lowHueMax: number;
};

type Props = {
  draft: PrescriptionMapDoc;
  maps: PrescriptionMapDoc[];
  referenceMaps: PrescriptionMapDoc[];
  traceImages: TraceImage[];
  paddockReady: boolean;
  importing: boolean;
  compareOpen: boolean;
  compareAId: string;
  compareBId: string;
  compareHigh: string;
  compareLow: string;
  draw: DrawControls;
  onImport: (files: File[]) => void;
  onCopy: (sourceId: string) => void;
  onToggleCompare: () => void;
  onCompareA: (id: string) => void;
  onCompareB: (id: string) => void;
  onCompareHigh: (value: string) => void;
  onCompareLow: (value: string) => void;
  onRunCompare: () => void;
  onRunImageCompare: (request: ImageCompareRequest) => void;
  onExport: () => void;
};

export function PrescriptionMapTools({
  draft,
  maps,
  referenceMaps,
  traceImages,
  paddockReady,
  importing,
  compareOpen,
  compareAId,
  compareBId,
  compareHigh,
  compareLow,
  draw,
  onImport,
  onCopy,
  onToggleCompare,
  onCompareA,
  onCompareB,
  onCompareHigh,
  onCompareLow,
  onRunCompare,
  onRunImageCompare,
  onExport,
}: Props) {
  const [highImageId, setHighImageId] = useState('');
  const [lowImageId, setLowImageId] = useState('');
  const [highHueMin, setHighHueMin] = useState('80');
  const [lowHueMax, setLowHueMax] = useState('40');
  const imageMode = traceImages.length >= 2;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!paddockReady}
          onClick={draw.startDraw}
          className="px-3 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold disabled:opacity-40"
        >
          Draw zone
        </button>
        <label
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm ${paddockReady ? 'cursor-pointer' : 'opacity-40'}`}
        >
          <Upload className="w-4 h-4" />
          {importing ? 'Importing…' : 'Import'}
          <input
            type="file"
            className="sr-only"
            accept=".geojson,.json,.zip,.shp,.dbf,.shx,.prj,.cpg"
            multiple
            disabled={importing || !paddockReady}
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (files.length > 0) onImport(files);
            }}
          />
        </label>
        <select
          className="rounded-lg border px-2 py-2 text-sm"
          defaultValue=""
          onChange={(e) => {
            const id = e.target.value;
            e.target.value = '';
            if (id) onCopy(id);
          }}
        >
          <option value="">Copy zones from…</option>
          {maps
            .filter((m) => m.id !== draft.id)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
        <button
          type="button"
          onClick={onToggleCompare}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm"
        >
          <GitCompare className="w-4 h-4" /> Compare layers
        </button>
        <button
          type="button"
          onClick={onExport}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm"
        >
          <Download className="w-4 h-4" /> Export shapefile
        </button>
      </div>

      {compareOpen && (
        <div className="rounded-xl border bg-violet-50 p-3 text-sm space-y-2">
          <span className="font-semibold block">High on A, low on B</span>
          {imageMode ? (
            <>
              <p className="text-xs text-slate-600">
                Place both maps on the paddock first. Green is high and red is low on the
                red-to-green ramp, so NDVI as A and yield as B highlights high biomass with low yield.
              </p>
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  className="rounded border px-2 py-1.5"
                  value={highImageId}
                  onChange={(e) => setHighImageId(e.target.value)}
                >
                  <option value="">Map A (high), e.g. NDVI</option>
                  {traceImages.map((image) => (
                    <option key={image.id} value={image.id}>
                      {image.name}
                    </option>
                  ))}
                </select>
                <select
                  className="rounded border px-2 py-1.5"
                  value={lowImageId}
                  onChange={(e) => setLowImageId(e.target.value)}
                >
                  <option value="">Map B (low), e.g. yield</option>
                  {traceImages.map((image) => (
                    <option key={image.id} value={image.id}>
                      {image.name}
                    </option>
                  ))}
                </select>
                <input
                  className="rounded border px-2 py-1.5"
                  placeholder="A hue at least (green 80)"
                  value={highHueMin}
                  onChange={(e) => setHighHueMin(e.target.value)}
                />
                <input
                  className="rounded border px-2 py-1.5"
                  placeholder="B hue at most (red 40)"
                  value={lowHueMax}
                  onChange={(e) => setLowHueMax(e.target.value)}
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  onRunImageCompare({
                    highId: highImageId,
                    lowId: lowImageId,
                    highHueMin: Number(highHueMin),
                    lowHueMax: Number(lowHueMax),
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-violet-700 text-white text-sm font-semibold"
              >
                Highlight difference
              </button>
            </>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  className="rounded border px-2 py-1.5"
                  value={compareAId}
                  onChange={(e) => onCompareA(e.target.value)}
                >
                  <option value="">Reference A (high)</option>
                  {referenceMaps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <select
                  className="rounded border px-2 py-1.5"
                  value={compareBId}
                  onChange={(e) => onCompareB(e.target.value)}
                >
                  <option value="">Reference B (low)</option>
                  {referenceMaps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <input
                  className="rounded border px-2 py-1.5"
                  placeholder="A ≥ (e.g. biomass 0.7)"
                  value={compareHigh}
                  onChange={(e) => onCompareHigh(e.target.value)}
                />
                <input
                  className="rounded border px-2 py-1.5"
                  placeholder="B ≤ (e.g. yield 2 t/ha)"
                  value={compareLow}
                  onChange={(e) => onCompareLow(e.target.value)}
                />
              </div>
              <button
                type="button"
                onClick={onRunCompare}
                className="px-3 py-1.5 rounded-lg bg-violet-700 text-white text-sm font-semibold"
              >
                Add difference zones
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
