# Agent notes

## Satellite imagery key and site publish

The live satellite map uses Esri World Imagery. The browser needs `VITE_ARCGIS_API_KEY` in `.env`. Vite bakes that key into the JavaScript build.

Never print the key. Never commit `.env`. Never push or deploy unless the user asks.

### What only the user can do

Creating the key needs their Esri login. If `.env` has no `VITE_ARCGIS_API_KEY`, stop and tell them to follow README **Satellite imagery key**. Do not invent a key. Do not use the old keyless `server.arcgisonline.com` tiles.

### What the agent does after the key is in `.env`

```bash
npm run site:check-key
npm run site:publish
```

`site:check-key` asks Esri for one World Imagery tile and reports success or the HTTP status. It does not print the key.

`site:publish` checks the key, builds this app, and copies `dist/` to `../PUFworks-site/public/prescription/`. Override the site path with `PUFWORKs_SITE` if needed.

Local preview after publish: `http://localhost:5180/prescription/` when the site dev server is running.

Restart `npm run dev` after the key is first added, otherwise the local app on port 3010 still has the old empty key.
