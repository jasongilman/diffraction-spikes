import { defineConfig } from 'vite';

// Demo page build: index.html + bundled component, output to dist-demo/.
export default defineConfig({
  base: './',
  build: { outDir: 'dist-demo', emptyOutDir: true, target: 'es2022' },
  worker: { format: 'es' },
});
