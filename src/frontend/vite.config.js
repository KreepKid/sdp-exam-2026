import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = process.env.BACKEND_PROXY_URL || 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target },
      '/resources': { target },
      '/socket.io': { target, ws: true },
      '/healthz': { target },
    },
  },
});
