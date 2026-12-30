import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** In development the cloud runs on port 8787. The page and the cloud then share one address, as on the live site. */
const cloud = process.env.CLOUD ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      // The desk runs the screens of the desktop app. They load the whole protocol, and its checks need zod,
      // which makes code from strings. The page forbids that, so they get the part without the checks.
      {
        find: /^@agenticpane\/protocol$/,
        replacement: fileURLToPath(new URL('../../packages/protocol/src/web.ts', import.meta.url)),
      },
      {
        find: /^@agenticpane\/protocol\/resize$/,
        replacement: fileURLToPath(new URL('../../packages/protocol/src/resize.ts', import.meta.url)),
      },
    ],
    // The desktop screens live in another folder. They must use the same copy of these, or React breaks.
    // The server image installs only the web app, so they must also come from here.
    dedupe: [
      'react',
      'react-dom',
      '@wizeworks/silicaui-react',
      'lucide-react',
      '@xterm/xterm',
      '@xterm/addon-fit',
      '@xterm/addon-web-links',
      '@xterm/addon-webgl',
    ],
  },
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
