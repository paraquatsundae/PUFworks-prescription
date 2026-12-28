/**
 * Compare two placed false-colour maps. Keep pixels where A is high and B is low,
 * for example high NDVI biomass and low yield.
 */
import { geometryForMask, redGreenHue } from './traceColorZones';
import {
  lonLatOnPlacement,
  pixelOnPlacement,
  type TracePlacement,
} from './tracePlacement';
import type { TraceImageBounds } from './traceTiff';

export type TraceCompareImage = {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  bounds: TraceImageBounds;
  placement: TracePlacement;
};

function sampleHue(image: TraceCompareImage, x: number, y: number): number | null {
  const i = (y * image.width + x) * 4;
  if (image.pixels[i + 3] < 16) return null;
  return redGreenHue(image.pixels[i], image.pixels[i + 1], image.pixels[i + 2]);
}

/** One geometry covering pixels that are high on A and low on B. */
export function geometryForHighLowImages(args: {
  high: TraceCompareImage;
  low: TraceCompareImage;
  highHueMin: number;
  lowHueMax: number;
  minPixels?: number;
}): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  const { high, low, highHueMin, lowHueMax } = args;
  const mask = new Uint8ClampedArray(high.width * high.height * 4);
  let marked = 0;
  for (let y = 0; y < high.height; y += 1) {
    for (let x = 0; x < high.width; x += 1) {
      const hueA = sampleHue(high, x, y);
      if (hueA == null || hueA < highHueMin) continue;
      const [lon, lat] = lonLatOnPlacement(x, y, high.width, high.height, high.placement);
      const pixelB = pixelOnPlacement(lon, lat, low.width, low.height, low.placement);
      if (!pixelB) continue;
      const hueB = sampleHue(low, pixelB.x, pixelB.y);
      if (hueB == null || hueB > lowHueMax) continue;
      const i = (y * high.width + x) * 4;
      mask[i] = 255;
      mask[i + 1] = 255;
      mask[i + 2] = 255;
      mask[i + 3] = 255;
      marked += 1;
    }
  }
  if (marked === 0) return null;
  return geometryForMask({
    data: mask,
    width: high.width,
    height: high.height,
    bounds: high.bounds,
    placement: high.placement,
    minPixels: args.minPixels ?? 1,
  });
}
