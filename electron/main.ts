import { createServer } from 'node:http';
import path from 'node:path';
import { BrowserWindow, app } from 'electron';
import { createApp } from '../server/app.ts';

declare const __dirname: string;

function distDir(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'dist');
  return path.join(__dirname, '..', '..', 'dist');
}

const DESKTOP_PORT = 4173;

async function listen(): Promise<number> {
  const server = createServer(createApp(distDir()));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(DESKTOP_PORT, '127.0.0.1', resolve);
  });
  return DESKTOP_PORT;
}

async function createWindow() {
  const port = await listen();
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'PUF Prescription',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await win.loadURL(`http://127.0.0.1:${port}/`);
}

app.whenReady().then(() => {
  void createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});
