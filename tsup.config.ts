import { defineConfig } from 'tsup'

export default defineConfig({
  entry: {
    client: 'src/client.ts',
    server: 'src/server.ts',
  },
  format: ['esm'],
  target: 'node18',
  sourcemap: true,
  clean: true,
})
