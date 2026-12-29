import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import L from '../../../src/lib/leaflet-setup';
import {
  addShift,
  metresBetween,
  shiftPoint,
  type GpsPass,
  type GpsPoint,
  type GpsShift,
} from './gpsAlign';

type Props = {
  active: boolean;
  picking: boolean;
  adjusting: boolean;
  mapPoint: GpsPoint | null;
  gpsPoint: GpsPoint | null;
  passes: GpsPass[];
  shift: GpsShift;
  onPickMapPoint: (point: GpsPoint) => void;
  onShift: (shift: GpsShift) => void;
};

function markerIcon(color: string, label: string): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<div title="${label}" style="width:18px;height:18px;border-radius:999px;border:2px solid white;background:${color};box-shadow:0 0 0 1px ${color}"></div>`,
  });
}

export function GpsAlignLayer({
  active,
  picking,
  adjusting,
  mapPoint,
  gpsPoint,
  passes,
  shift,
  onPickMapPoint,
  onShift,
}: Props) {
  const map = useMap();
  const shiftRef = useRef(shift);
  const onShiftRef = useRef(onShift);
  const onPickRef = useRef(onPickMapPoint);
  shiftRef.current = shift;
  onShiftRef.current = onShift;
  onPickRef.current = onPickMapPoint;

  useEffect(() => {
    if (!active) return;
    const group = L.layerGroup().addTo(map);
    for (const pass of passes) {
      L.marker([pass.gps.lat, pass.gps.lon], {
        icon: markerIcon('#93c5fd', `Pass ${pass.headingDeg}°`),
        interactive: false,
        keyboard: false,
      }).addTo(group);
    }
    if (gpsPoint) {
      L.marker([gpsPoint.lat, gpsPoint.lon], {
        icon: markerIcon('#2563eb', 'Average sprayer GPS'),
        interactive: false,
        keyboard: false,
      }).addTo(group);
    }
    // While re-picking, hide the old marker so the ground marker underneath is visible.
    if (mapPoint && !picking) {
      const shown = shiftPoint(mapPoint, shift);
      L.marker([shown.lat, shown.lon], {
        icon: markerIcon('#ea580c', 'Map point'),
        interactive: false,
        keyboard: false,
      }).addTo(group);
    }
    return () => {
      map.removeLayer(group);
    };
  }, [active, gpsPoint, map, mapPoint, passes, picking, shift]);

  useEffect(() => {
    if (!active || !picking) return;
    const onClick = (event: L.LeafletMouseEvent) => {
      onPickRef.current({ lat: event.latlng.lat, lon: event.latlng.lng });
    };
    map.on('click', onClick);
    map.getContainer().style.cursor = 'crosshair';
    return () => {
      map.off('click', onClick);
      map.getContainer().style.cursor = '';
    };
  }, [active, map, picking]);

  useEffect(() => {
    if (!active || !adjusting) return;
    const container = map.getContainer();
    let dragging = false;
    let start: L.LatLng | null = null;
    let origin = shiftRef.current;

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest('.leaflet-control')) return;
      dragging = true;
      origin = shiftRef.current;
      start = map.mouseEventToLatLng(event);
      map.dragging.disable();
      container.setPointerCapture(event.pointerId);
    };
    let frame = 0;
    let pending: GpsShift | null = null;
    const onPointerMove = (event: PointerEvent) => {
      if (!dragging || !start) return;
      const now = map.mouseEventToLatLng(event);
      const delta = metresBetween(
        { lat: start.lat, lon: start.lng },
        { lat: now.lat, lon: now.lng }
      );
      pending = addShift(origin, delta);
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (pending) onShiftRef.current(pending);
      });
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      start = null;
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      if (pending) onShiftRef.current(pending);
      pending = null;
      map.dragging.enable();
      if (container.hasPointerCapture(event.pointerId)) {
        container.releasePointerCapture(event.pointerId);
      }
    };

    container.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    container.style.cursor = 'grab';
    return () => {
      container.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      map.dragging.enable();
      container.style.cursor = '';
    };
  }, [active, adjusting, map]);

  return null;
}
