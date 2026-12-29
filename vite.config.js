import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `npm run dev` (hot reload) proxies the API and OCR files to the local server (`npm run serve`).
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:5180', '/vendor': 'http://127.0.0.1:5180' } },
})
