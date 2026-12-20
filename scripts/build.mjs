#!/usr/bin/env node
/**
 * Build the browser assets:
 *   1. Tailwind CSS  -> public/styles.css
 *   2. Alpine app    -> public/app.js (Alpine.js bundled in, no CDN needed)
 *
 * Run with: pnpm build
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(label, args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) {
    console.error(`\n[build] ${label} failed to start:`, result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`\n[build] ${label} exited with code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

console.log('▸ Building Tailwind CSS…');
const tailwindCli = path.join(root, 'node_modules', '@tailwindcss', 'cli', 'dist', 'index.mjs');
run('tailwindcss', [tailwindCli, '-i', 'src/styles.css', '-o', 'public/styles.css', '--minify']);

console.log('▸ Bundling Alpine.js app…');
await build({
  entryPoints: [path.join(root, 'src', 'client', 'app.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(root, 'public', 'app.js'),
  sourcemap: true,
  logLevel: 'info',
});

console.log('\n✓ Build complete. Run "pnpm start" to launch Boardly.');
