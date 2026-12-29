/**
 * Spray grids list every cell of a paddock with an on/off `spray` column.
 * Only the cells marked on are targets.
 */

const SPRAY_COLUMNS = new Set(['spray', 'spray_flag', 'sprayflag', 'is_spray', 'to_spray']);
const ON = new Set(['1', 't', 'true', 'y', 'yes', 'on']);
const OFF = new Set(['0', 'f', 'false', 'n', 'no', 'off', '', '?']);

export type SprayGrid = {
  /** Cells in the grid before the off cells were dropped. */
  sprayGridCells?: number;
};

export function isSprayColumn(name: string): boolean {
  return SPRAY_COLUMNS.has(name.trim().toLowerCase());
}

/** True for on, false for off, null when the value is something other than an on/off flag. */
export function readSprayFlag(value: unknown): boolean | null {
  if (value == null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : null;
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  if (ON.has(text)) return true;
  if (OFF.has(text)) return false;
  const n = Number(text);
  return n === 1 ? true : n === 0 ? false : null;
}

/** Drop off cells from a parsed collection. Columns holding rates or names are left alone. */
export function keepSprayCells<T extends GeoJSON.FeatureCollection & SprayGrid>(fc: T): T {
  if (fc.sprayGridCells != null) return fc;
  const sample = fc.features.find((feature) => feature?.properties)?.properties;
  const key = sample && Object.keys(sample).find(isSprayColumn);
  if (!key) return fc;
  const kept: GeoJSON.Feature[] = [];
  for (const feature of fc.features) {
    const flag = readSprayFlag(feature?.properties?.[key]);
    if (flag == null) return fc;
    if (flag) kept.push(feature);
  }
  return { ...fc, features: kept, sprayGridCells: fc.features.length };
}

const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/**
 * Drop off cells from the raw .shp and .dbf bytes, so a grid of hundreds of
 * thousands of cells never has to be parsed. Null when this is not a spray grid.
 */
export function keepSprayRecords(
  shp: Uint8Array,
  dbf: Uint8Array
): { shp: Uint8Array; dbf: Uint8Array; cells: number; kept: number } | null {
  if (shp.byteLength < 100 || dbf.byteLength < 33) return null;
  const dbfView = view(dbf);
  const count = dbfView.getUint32(4, true);
  const headerLength = dbfView.getUint16(8, true);
  const recordLength = dbfView.getUint16(10, true);
  if (count === 0 || recordLength === 0 || headerLength + count * recordLength > dbf.byteLength) return null;

  let offset = 1;
  let field: { offset: number; length: number } | null = null;
  for (let at = 32; at + 32 <= headerLength && dbf[at] !== 0x0d; at += 32) {
    const raw = dbf.subarray(at, at + 11);
    const end = raw.indexOf(0);
    const name = ascii(raw.subarray(0, end < 0 ? 11 : end));
    const type = String.fromCharCode(dbf[at + 11]);
    const length = dbf[at + 16];
    if (isSprayColumn(name) && 'NFLC'.includes(type)) {
      field = { offset, length };
      break;
    }
    offset += length;
  }
  if (!field || field.offset + field.length > recordLength) return null;

  const shpView = view(shp);
  const keep: Array<{ index: number; start: number; size: number }> = [];
  let shpSize = 100;
  let start = 100;
  for (let index = 0; index < count; index += 1) {
    if (start + 8 > shp.byteLength) return null;
    const size = 8 + shpView.getInt32(start + 4) * 2;
    if (size < 8 || start + size > shp.byteLength) return null;
    const at = headerLength + index * recordLength + field.offset;
    const flag = readSprayFlag(ascii(dbf.subarray(at, at + field.length)));
    if (flag == null) return null;
    if (flag) {
      keep.push({ index, start, size });
      shpSize += size;
    }
    start += size;
  }

  const outShp = new Uint8Array(shpSize);
  outShp.set(shp.subarray(0, 100));
  view(outShp).setInt32(24, shpSize / 2);
  const outDbf = new Uint8Array(headerLength + keep.length * recordLength + 1);
  outDbf.set(dbf.subarray(0, headerLength));
  view(outDbf).setUint32(4, keep.length, true);
  outDbf[outDbf.byteLength - 1] = 0x1a;
  let shpAt = 100;
  keep.forEach((record, i) => {
    outShp.set(shp.subarray(record.start, record.start + record.size), shpAt);
    shpAt += record.size;
    const from = headerLength + record.index * recordLength;
    outDbf.set(dbf.subarray(from, from + recordLength), headerLength + i * recordLength);
  });
  return { shp: outShp, dbf: outDbf, cells: count, kept: keep.length };
}
