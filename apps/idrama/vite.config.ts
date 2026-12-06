import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/idrama/',
  plugins: [react()],
  css: { postcss: { plugins: [] } },
  build: {
    outDir: '../../build/web/idrama',
    emptyOutDir: true,
    target: 'es2020',
    chunkSizeWarningLimit: 1600,
  },
});
