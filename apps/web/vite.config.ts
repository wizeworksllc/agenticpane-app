import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** In development the cloud runs on port 8787. The page and the cloud then share one address, as on the live site. */
const cloud = process.env.CLOUD ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 4181,
    proxy: {
      '/api': { target: cloud, changeOrigin: false },
      '/relay': { target: cloud, ws: true, changeOrigin: false },
    },
  },
  build: {
    // The cloud allows no code or fonts inside the page itself.
    assetsInlineLimit: 0,
  },
});
