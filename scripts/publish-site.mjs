/**
 * Build the prescription app with the local ArcGIS key and copy it into the
 * PUFworks site, the same way the chill calculator is hosted as static files.
 *
 * Does not commit, push, or deploy.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { missingKeyMessage, probeEsriTile, readArcgisKey } from './esri-key.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteRoot = path.resolve(process.env.PUFWORKs_SITE || path.join(root, '..', 'PUFworks-site'));
const dest = path.join(siteRoot, 'public', 'prescription');

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: false });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed`);
  }
}

const key = readArcgisKey(root);
if (!key) {
  console.error(missingKeyMessage());
  process.exit(1);
}

if (!existsSync(path.join(siteRoot, 'public'))) {
  console.error(`PUFworks site not found at ${siteRoot}. Set PUFWORKs_SITE to the site repo.`);
  process.exit(1);
}

const probe = await probeEsriTile(key);
if (!probe.ok) {
  console.error(
    `Esri did not return a satellite tile for this key (HTTP ${probe.status}). Fix the key before publishing.`
  );
  process.exit(1);
}

run('npm', ['run', 'build']);

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(path.join(root, 'dist'), dest, { recursive: true });

const indexPath = path.join(dest, 'index.html');
let html = readFileSync(indexPath, 'utf8');
if (!html.includes('rel="canonical"')) {
  html = html.replace(
    '<title>PUF Prescription</title>',
    [
      '<meta name="description" content="PUF Prescription — draw variable-rate zones, trace imagery, and export a shapefile. Runs in the browser." />',
      '    <link rel="canonical" href="https://pufworks.farm/prescription/" />',
      '    <title>PUF Prescription · PUFworks</title>',
    ].join('\n    ')
  );
  writeFileSync(indexPath, html);
}

const assetsDir = path.join(dest, 'assets');
const jsName = existsSync(assetsDir)
  ? readdirSync(assetsDir).find((name) => name.startsWith('index-') && name.endsWith('.js'))
  : null;
if (!jsName) {
  console.error('Published build is missing the app JavaScript bundle.');
  process.exit(1);
}
const bundle = readFileSync(path.join(assetsDir, jsName), 'utf8');
if (!bundle.includes('ibasemaps-api.arcgis.com')) {
  console.error('Published build is not requesting Esri World Imagery.');
  process.exit(1);
}
if (!bundle.includes(key)) {
  console.error('Published build does not contain the ArcGIS key from .env. Rebuild after setting the key.');
  process.exit(1);
}

console.log(`Published prescription app to ${dest}`);
console.log('Local site preview: http://localhost:5180/prescription/');
console.log('This script does not push or deploy. Ask before putting it on pufworks.farm.');
