import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { '/api/counter': 'http://127.0.0.1:8765', '/stream': 'http://127.0.0.1:8765' } },
  build: { chunkSizeWarningLimit: 2000 },
})
