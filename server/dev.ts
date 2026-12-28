import express from 'express';
import { createServer as createViteServer } from 'vite';
import { registerTileProxyRoutes } from './tileProxy.ts';

const app = express();
registerTileProxyRoutes(app);
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

const vite = await createViteServer({
  server: { middlewareMode: true, hmr: { port: 24679 } },
  appType: 'spa',
});
app.use(vite.middlewares);

const port = 3010;
app.listen(port, '127.0.0.1', () => {
  console.log(`PUF Prescription workshop: http://127.0.0.1:${port}`);
});
