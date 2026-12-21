import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [tailwindcss()],
  server: { port: 4180 },
  build: {
    // A strict browser rule on the live site allows no code or fonts inside the page itself.
    assetsInlineLimit: 0,
    rollupOptions: { input: ['index.html', '404.html'] },
  },
});
