import { TileLayer } from 'react-leaflet';
import { CachedTileLayer } from './CachedTileLayer';
import { CARTO_ATTRIBUTION, cartoBasemapEnabled, cartoBasemapKey, cartoTileUrl } from '../../lib/cartoBasemap';
import type { BasemapPack } from '../../lib/basemapPack';
import {
  ESRI_WORLD_IMAGERY_ATTRIBUTION,
  esriApiKey,
  esriWorldImageryTileTemplate,
} from '../../lib/esriBasemap';

/**
 * Live satellite imagery is Esri World Imagery, requested by the browser.
 * A saved offline pack, when one exists, is drawn from IndexedDB first.
 *
 * Street tiles and the place-name overlay are CARTO. Those tiles are requested
 * only when a key is set and the page host is allowed to use it. Without that,
 * the overlay stays off and the satellite imagery remains visible.
 */
export function OrchardMapBasemapLayers({
  farmId,
  mapLayer,
  basemapPack,
  isOnline,
}: {
  farmId: string;
  mapLayer: 'vector' | 'satellite';
  basemapPack: BasemapPack | null;
  isOnline: boolean;
}) {
  const esriKey = esriApiKey();
  const cartoKey = cartoBasemapKey();
  const cartoOn = cartoBasemapEnabled();
  return (
    <>
      {mapLayer === 'satellite' && basemapPack ? (
        <CachedTileLayer farmId={farmId} offlineOnly={!isOnline} />
      ) : mapLayer === 'satellite' && esriKey ? (
        <TileLayer
          url={esriWorldImageryTileTemplate(esriKey)}
          attribution={ESRI_WORLD_IMAGERY_ATTRIBUTION}
          maxZoom={20}
          maxNativeZoom={19}
        />
      ) : mapLayer === 'satellite' || !cartoOn ? null : (
        <TileLayer url={cartoTileUrl('light_all', cartoKey)} attribution={CARTO_ATTRIBUTION} />
      )}
      {mapLayer === 'satellite' && !basemapPack && esriKey && cartoOn ? (
        <TileLayer
          url={cartoTileUrl('rastertiles/voyager_only_labels', cartoKey)}
          attribution={CARTO_ATTRIBUTION}
          zIndex={10}
        />
      ) : null}
    </>
  );
}
