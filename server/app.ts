import express from 'express';
import path from 'node:path';
import { registerTileProxyRoutes } from './tileProxy.ts';

export function createApp(distDir: string) {
  const app = express();
  registerTileProxyRoutes(app);
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
  return app;
}
