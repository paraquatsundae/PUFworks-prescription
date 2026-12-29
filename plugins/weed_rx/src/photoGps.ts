export type PhotoGps = {
  lat: number;
  lon: number;
  altitudeM: number | null;
  yawDeg: number | null;
  focalMm: number | null;
  sensorWidthMm: number | null;
};

type TiffGps = {
  lat: number;
  lon: number;
  altitudeM: number | null;
  yawDeg: number | null;
};

type CameraExif = {
  focalMm: number | null;
  sensorWidthMm: number | null;
};

function dmsToDeg(parts: number[], ref: string): number {
  const deg = parts[0] + parts[1] / 60 + (parts[2] ?? 0) / 3600;
  return ref === 'S' || ref === 'W' ? -deg : deg;
}

function rationals(view: DataView, offset: number, count: number, little: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = offset + i * 8;
    const n = view.getUint32(at, little);
    const d = view.getUint32(at + 4, little);
    out.push(d ? n / d : 0);
  }
  return out;
}

function ifdMap(view: DataView, offset: number, little: boolean): Map<number, [number, number, number]> {
  const count = view.getUint16(offset, little);
  const entries = new Map<number, [number, number, number]>();
  let pos = offset + 2;
  for (let i = 0; i < count; i += 1) {
    const tag = view.getUint16(pos, little);
    const typ = view.getUint16(pos + 2, little);
    const n = view.getUint32(pos + 4, little);
    const val = view.getUint32(pos + 8, little);
    entries.set(tag, [typ, n, val]);
    pos += 12;
  }
  return entries;
}

function ascii(view: DataView, entry: [number, number, number], little: boolean): string {
  const [, n, val] = entry;
  const bytes: number[] = [];
  if (n <= 4) {
    const packed = new DataView(new ArrayBuffer(4));
    packed.setUint32(0, val, little);
    for (let i = 0; i < n; i += 1) bytes.push(packed.getUint8(i));
  } else {
    for (let i = 0; i < n; i += 1) bytes.push(view.getUint8(val + i));
  }
  return String.fromCharCode(...bytes).split('\u0000')[0];
}

function inlineValue(entry: [number, number, number], little: boolean): number {
  const [typ, , val] = entry;
  if (typ === 3) return little ? val & 0xffff : val >>> 16;
  return val;
}

function entryNumber(view: DataView, entry: [number, number, number] | undefined, little: boolean): number | null {
  if (!entry) return null;
  const [typ, count, val] = entry;
  if (typ === 5 || typ === 10) {
    const parts = rationals(view, val, Math.max(1, count), little);
    return Number.isFinite(parts[0]) ? parts[0] : null;
  }
  if (typ === 3 || typ === 4 || typ === 9) {
    const n = inlineValue(entry, little);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function tiffView(bytes: Uint8Array): { view: DataView; little: boolean; ifd0: number } | null {
  if (bytes.length < 16) return null;
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  const big = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!little && !big) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { view, little, ifd0: view.getUint32(4, little) };
}

export function gpsFromTiff(bytes: Uint8Array): TiffGps | null {
  const tiff = tiffView(bytes);
  if (!tiff) return null;
  const { view, little, ifd0 } = tiff;
  const root = ifdMap(view, ifd0, little);
  const gpsPtr = root.get(0x8825);
  if (!gpsPtr) return null;
  const gps = ifdMap(view, gpsPtr[2], little);
  const lat = gps.get(2);
  const lon = gps.get(4);
  if (!lat || !lon) return null;
  const latRef = gps.get(1) ? ascii(view, gps.get(1) as [number, number, number], little) : 'N';
  const lonRef = gps.get(3) ? ascii(view, gps.get(3) as [number, number, number], little) : 'E';
  let altitudeM: number | null = null;
  if (gps.get(6)) {
    altitudeM = rationals(view, (gps.get(6) as [number, number, number])[2], 1, little)[0];
    if (gps.get(5) && ascii(view, gps.get(5) as [number, number, number], little) === '1') {
      altitudeM = -altitudeM;
    }
  }
  const yawDeg = entryNumber(view, gps.get(17), little);
  return {
    lat: dmsToDeg(rationals(view, lat[2], 3, little), latRef),
    lon: dmsToDeg(rationals(view, lon[2], 3, little), lonRef),
    altitudeM,
    yawDeg: yawDeg != null && Number.isFinite(yawDeg) ? yawDeg : null,
  };
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i < bytes.length - 8) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

function sensorWidthFromPlane(
  widthPx: number | null,
  resolution: number | null,
  unit: number | null
): number | null {
  if (widthPx == null || widthPx <= 0 || resolution == null || resolution <= 0) return null;
  const mmPerUnit = unit === 3 ? 10 : 25.4;
  const widthMm = (widthPx / resolution) * mmPerUnit;
  return widthMm > 0 ? widthMm : null;
}

function cameraFromTiff(bytes: Uint8Array, jpegWidthPx: number | null): CameraExif {
  const empty = { focalMm: null, sensorWidthMm: null };
  const tiff = tiffView(bytes);
  if (!tiff) return empty;
  const { view, little, ifd0 } = tiff;
  const root = ifdMap(view, ifd0, little);
  const exifPtr = root.get(0x8769);
  const exif = exifPtr ? ifdMap(view, exifPtr[2], little) : new Map<number, [number, number, number]>();
  const focalMm = entryNumber(view, exif.get(0x920a) ?? root.get(0x920a), little);
  const widthPx = entryNumber(view, exif.get(0xa002), little) ?? jpegWidthPx;
  const sensorWidthMm = sensorWidthFromPlane(
    widthPx,
    entryNumber(view, exif.get(0xa20e), little),
    entryNumber(view, exif.get(0xa210), little)
  );
  return {
    focalMm: focalMm != null && focalMm > 0 ? focalMm : null,
    sensorWidthMm,
  };
}

function xmpNumber(text: string, key: string): number | null {
  const token = `${key}="`;
  const at = text.indexOf(token);
  if (at < 0) return null;
  const start = at + token.length;
  const end = text.indexOf('"', start);
  if (end < 0) return null;
  const value = Number(text.slice(start, end));
  return Number.isFinite(value) ? value : null;
}

function xmpText(text: string, key: string): string | null {
  const token = `${key}="`;
  const at = text.indexOf(token);
  if (at < 0) return null;
  const start = at + token.length;
  const end = text.indexOf('"', start);
  if (end < 0) return null;
  return text.slice(start, end);
}

function sensorFromPrincipalPoint(text: string): number | null {
  const raw = xmpText(text, 'Camera:PrincipalPoint') ?? xmpText(text, 'PrincipalPoint');
  if (!raw) return null;
  const x = Number(raw.split(',')[0]);
  return Number.isFinite(x) && x > 0 ? x * 2 : null;
}

function xmpFields(bytes: Uint8Array): {
  altitudeM?: number;
  yawDeg?: number;
  lat?: number;
  lon?: number;
  focalMm?: number;
  sensorWidthMm?: number;
} {
  const text = new TextDecoder('latin1').decode(bytes);
  const out: {
    altitudeM?: number;
    yawDeg?: number;
    lat?: number;
    lon?: number;
    focalMm?: number;
    sensorWidthMm?: number;
  } = {};
  const altitudeM = xmpNumber(text, 'RelativeAltitude') ?? xmpNumber(text, 'AboveGroundAltitude');
  const yawDeg = xmpNumber(text, 'FlightYawDegree') ?? xmpNumber(text, 'Camera:Yaw');
  const lat = xmpNumber(text, 'GpsLatitude');
  const lon = xmpNumber(text, 'GpsLongitude');
  const focalMm = xmpNumber(text, 'PerspectiveFocalLength');
  const sensorWidthMm = sensorFromPrincipalPoint(text);
  if (altitudeM != null) out.altitudeM = altitudeM;
  if (yawDeg != null) out.yawDeg = yawDeg;
  if (lat != null) out.lat = lat;
  if (lon != null) out.lon = lon;
  if (focalMm != null) out.focalMm = focalMm;
  if (sensorWidthMm != null) out.sensorWidthMm = sensorWidthMm;
  return out;
}

function findExifTiff(bytes: Uint8Array): Uint8Array | null {
  const marker = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  for (let i = 0; i < bytes.length - 8; i += 1) {
    let match = true;
    for (let j = 0; j < marker.length; j += 1) {
      if (bytes[i + j] !== marker[j]) {
        match = false;
        break;
      }
    }
    if (match) return bytes.subarray(i + marker.length);
  }
  return null;
}

export function readPhotoGps(bytes: Uint8Array): PhotoGps | null {
  const tiff = findExifTiff(bytes);
  const gps = tiff ? gpsFromTiff(tiff) : null;
  const extra = xmpFields(bytes);
  const camera = tiff ? cameraFromTiff(tiff, jpegSize(bytes)?.width ?? null) : { focalMm: null, sensorWidthMm: null };
  const lat = gps && Number.isFinite(gps.lat) ? gps.lat : extra.lat;
  const lon = gps && Number.isFinite(gps.lon) ? gps.lon : extra.lon;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    lat,
    lon,
    altitudeM: extra.altitudeM ?? gps?.altitudeM ?? null,
    yawDeg: extra.yawDeg ?? gps?.yawDeg ?? null,
    focalMm: extra.focalMm ?? camera.focalMm,
    sensorWidthMm: camera.sensorWidthMm ?? extra.sensorWidthMm ?? null,
  };
}
