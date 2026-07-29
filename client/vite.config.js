import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5171,
    proxy: {
      // Forwards to `wrangler dev` (see package.json's "dev:worker" script),
      // which now serves the entire API — there's no separate Node server
      // anymore.
      '/api': {
        target: 'http://127.0.0.1:8788',
        changeOrigin: true,
      }
    },
    watch: {
      usePolling: true
    }
  }
})
