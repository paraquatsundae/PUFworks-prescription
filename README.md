# PUF Prescription

Standalone offline app for prescription maps. Draw variable-rate zones, place a GeoTIFF or drone photo as a trace underlay, import paddock boundaries, and export a John Deere shapefile. No farm login and no cloud store. Weed RX stays in the repo for later work and is off the page for now.

This is a separate app from PUF-AM. Maps and paddocks stay on this machine in IndexedDB.

## Run from source

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:3010`.

The live satellite map is Esri World Imagery. The browser asks Esri for each map tile. That is why the same app can sit on pufworks.farm as a static page.

## Satellite imagery key

Esri will not serve those tiles without an API key. The key is created in your Esri account. After the key is saved on this machine, a person or an agent can check it and publish the site copy.

1. Copy `.env.example` to `.env`.
2. Sign in at [https://location.arcgis.com](https://location.arcgis.com).
3. Open **My portal**, then **Content → My content → New item → Developer credentials → API key credentials**.
4. Choose **Public application**. Choose **No item access**.
5. Tick **Basemap styles service**. Leave the other services unticked.
6. Set the referrers to:
   - `https://pufworks.farm`
   - `https://www.pufworks.farm`
   - `http://127.0.0.1:3010`
   - `http://localhost:3010`
   - `http://localhost:5180`
   - `http://127.0.0.1:5180`
   - `http://127.0.0.1:4173`
7. Generate the key and copy it immediately. Esri shows it only once.
8. In the Location Platform dashboard, leave **pay-as-you-go** off. The free monthly tile allowance then stops the map instead of creating a bill.
9. Put the key in `.env`:

```bash
VITE_ARCGIS_API_KEY=paste-the-key-here
```

10. Check the key, then publish the site copy:

```bash
npm run site:check-key
npm run site:publish
```

`site:publish` builds this app and copies it to `../PUFworks-site/public/prescription/`. It does not push or deploy. Restart `npm run dev` after adding the key.

`VITE_CARTO_BASEMAP_KEY` is optional. It is only for the street map and place-name overlay. Without it, those CARTO tiles stay off so the map does not show CARTO’s “API KEY REQUIRED” notice. A free key is available at [https://carto.com/basemaps/apikey/](https://carto.com/basemaps/apikey/). Restrict the production key to `pufworks.farm`. CARTO will not let that same key also list `localhost`, so local maps stay without place names until a separate local key is added.

## Offline maps

1. **Paddocks** — import KML, ISOXML, GeoJSON, or a shapefile, or draw a boundary.
2. **Offline satellite** — in the desktop app or local dev server, download Landgate imagery for the paddocks or a searched place. After that the map uses the saved tiles. The hosted page uses Esri while online and does not save Esri tiles for offline use.
3. **Prescription maps** — pick a paddock, draw zones, and optionally add a local GeoTIFF or photo as a trace underlay. Those images work with no network.

## Desktop builds

```bash
npm run desktop:dist:linux:appimage
npm run desktop:dist:mac
npm run desktop:dist:win
```

Linux writes `release/PUF-Prescription-0.1.0.AppImage`. Mac writes unsigned zips for Intel and Apple Silicon: `release/PUF-Prescription-0.1.0-mac-x64.zip` and `release/PUF-Prescription-0.1.0-mac-arm64.zip`. Unzip and move `PUF Prescription.app` to Applications. The first launch is blocked by Gatekeeper until you right-click the app and choose Open. Windows writes `release/PUF-Prescription-0.1.0-win-x64.zip`. Unzip it and run `PUF Prescription.exe`.

The desktop packages keep English Electron locales only, pack the app into asar, and use maximum zip compression. The Linux AppImage uses xz compression. Rebuild after changing `.env`, because Vite bakes the satellite key into the packaged app.

The packaged app serves its own `/api/tiles` proxy so a Landgate satellite download still goes through this machine.

Landgate SLIP public imagery is Transaction Personal Use. Whoever runs this app is the consumer of that imagery. Esri imagery stays under Esri’s terms and is not covered by this app’s MIT licence. Show the Esri attribution on the map.

To refresh the pufworks.farm copy after the key is in `.env`, run `npm run site:publish`. That is the same static hosting pattern as the chill calculator.
