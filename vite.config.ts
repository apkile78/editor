import { defineConfig } from 'vite';

// Relative asset paths keep the build deployable at both a domain root and
// a GitHub Pages repository subpath.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
    manifest: 'asset-manifest.json',
    assetsInlineLimit: 4096,
  },
  worker: {
    format: 'es',
  },
});
