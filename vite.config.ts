import { defineConfig, type Plugin } from 'vitest/config';

/**
 * The inline worker is embedded as a string in the main bundle, but Vite still
 * emits its sourcemap as a separate asset. Drop it so dist/ holds exactly one
 * module and its map.
 */
const dropInlineWorkerMaps = (): Plugin => ({
  name: 'drop-inline-worker-maps',
  generateBundle(_options, bundle) {
    for (const name of Object.keys(bundle)) {
      if (/(^|\/)psf\.worker[^/]*\.js\.map$/.test(name)) delete bundle[name];
    }
  },
});

// Library build: one self-contained ES module (three.js and the PSF worker inlined).
export default defineConfig({
  plugins: [dropInlineWorkerMaps()],
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: () => 'spike-telescope.js',
    },
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    minify: true,
    target: 'es2022',
    // One self-contained file is intentional (three.js is most of it).
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      // Fully minify: the bundle is meant to be dropped into a page as-is (Vite
      // otherwise keeps whitespace in ES library builds). No code splitting:
      // everything goes into the one module.
      output: { codeSplitting: false, minify: true },
    },
  },
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
