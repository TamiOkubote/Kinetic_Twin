import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Built into the Python package so `python -m kinetic_twin` needs no Node at runtime.
export default defineConfig({
  plugins: [react()],
  base: '/static/',
  build: { outDir: '../kinetic_twin/static', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { proxy: { '/ws': { target: process.env.KT_BACKEND || 'ws://127.0.0.1:8000', ws: true } } },
});
