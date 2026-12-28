import { build } from 'esbuild';

await build({
  entryPoints: ['electron/main.ts'],
  bundle: true,
  minify: true,
  platform: 'node',
  format: 'cjs',
  outfile: 'electron/build/main.cjs',
  external: ['electron'],
  sourcemap: false,
});
