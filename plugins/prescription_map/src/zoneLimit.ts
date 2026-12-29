/** Most zones one map can hold. Larger layers make the editor unusable. */
export const MAX_ZONES_PER_MAP = 25_000;

/** Most shapes that can be read into one merged spray zone. */
export const MAX_SHAPES_TO_MERGE = 100_000;

export function formatCount(count: number): string {
  return count.toLocaleString('en-AU');
}

export function tooManyZones(count: number): boolean {
  return count > MAX_ZONES_PER_MAP;
}

export function tooManyZonesMessage(name: string, count: number, limit = MAX_ZONES_PER_MAP): string {
  return `"${name}" has ${formatCount(count)} shapes. One layer can hold up to ${formatCount(
    limit
  )}. Merge neighbouring shapes or split the layer, then import it again.`;
}
