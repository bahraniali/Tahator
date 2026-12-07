/**
 * Vite builds the browser app into dist/client: React, Tailwind 4 from the token file, hashed file names, one chunk per rare page.
 *
 * Rules: the server reads dist/client/index.html as the Inertia shell; scripts/build-client.mjs runs this build, pre-compresses
 * every file and fails above the 220 KB gzip first-load budget.
 * Never: inlines scripts or styles (the CSP allows only same-origin files); ships source maps to the server.
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'client',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    assetsDir: 'assets',
    manifest: 'manifest.json',
    sourcemap: false,
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
  server: { proxy: { '^/(?!src/|@|node_modules/).*': 'http://127.0.0.1:8300' } },
});
