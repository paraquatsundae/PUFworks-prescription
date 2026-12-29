export const PRESCRIPTION_MAPS_COLLECTION = 'prescription_maps' as const;

export type PrescriptionMapKind = 'prescription' | 'reference';

import type { ZoneColor } from './prescriptionZoneColors';
import type { ProductAmountUnit } from './prescriptionUnits';

export type PrescriptionZone = {
  id: string;
  label: string;
  groupId: string | null;
  rate: number | null;
  /** Optional scalar for reference layers (biomass index, yield t/ha, …). */
  value: number | null;
  /** Zone 1 — remainder of paddock after other zones are carved out. */
  isPaddockBase?: boolean;
  color?: ZoneColor;
  geojson: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  /**
   * Whole shape from before a GPS correction pushed part of it past the paddock
   * boundary. Ignored once `geojson` no longer matches `clippedKey`.
   */
  unclipped?: { geojson: GeoJSON.Polygon | GeoJSON.MultiPolygon; clippedKey: string };
};

/** A placed trace image saved on a reference map. Bytes live in Storage. */
export type TraceOverlayRecord = {
  imageUrl: string;
  storagePath: string;
  name: string;
  opacity: number;
  lat: number;
  lon: number;
  widthM: number;
  heightM: number;
  rotationDeg: number;
};

export type PrescriptionMapDoc = {
  id: string;
  name: string;
  /** Library folder — prescription saves use `Rx_maps`. */
  folder?: string | null;
  paddockId: string | null;
  kind: PrescriptionMapKind;
  productLabel: string;
  /** e.g. L/ha, kg/ha, t/ha */
  rateUnit: string;
  /** Total product column: L, kg, or t (tonnes). */
  productUnit: ProductAmountUnit;
  /**
   * Spot map (weed RX): zones are the targets only. Do not invent a paddock-base zone.
   */
  spot?: boolean;
  /** Grow each spray patch to at least this area in square metres. */
  minZoneAreaM2?: number | null;
  /**
   * Rate for the rest of the paddock. Null or missing on a spot map means
   * pure spot spray. A number is blanket + boost.
   */
  blanketRate?: number | null;
  /** Saved trace image and placement, used when this map is a reference layer. */
  traceOverlay?: TraceOverlayRecord | null;
  zones: PrescriptionZone[];
  /** Zones a GPS correction pushed wholly outside the paddock, kept so undo can restore them. */
  outsideZones?: PrescriptionZone[];
  createdAt: string;
  updatedAt: string;
};

export function newZoneId(): string {
  return `z_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function newMapId(): string {
  return `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function newGroupId(): string {
  return `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}