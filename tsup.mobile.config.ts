import { defineConfig } from 'tsup'

// Build configuration for nodejs-mobile-react-native
// Must target CommonJS (ESM not supported in nodejs-mobile)
export default defineConfig({
  entry: { main: 'src/mobile-entry.ts' },
  format: ['cjs'],
  target: 'node18',
  sourcemap: false,
  clean: false,
  outDir: 'dist-mobile',
  noExternal: [/.*/],  // bundle all deps into one file for nodejs-mobile
  legacyOutput: true,   // output .js instead of .cjs (required by nodejs-mobile)
  esbuildOptions(options) {
    // rn-bridge is injected at runtime by nodejs-mobile — not an npm package
    options.external = ['rn-bridge', ...(options.external ?? [])]
  },
})
