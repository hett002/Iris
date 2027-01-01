import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: '/Iris/',
  plugins: [react()],
  server: {
    allowedHosts: [
      '17d1fa7d-1f54-4a4f-85f0-c2bb9970ee26--5173.westus3.adcproxy.io',
    ],
  },
})
