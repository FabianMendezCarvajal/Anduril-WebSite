import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Relative base so the built site works from any folder or host (Vercel, Netlify, GitHub Pages, a preview link).
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      // Two pages: the site and the privacy note. dev.html is a dev-only harness and stays out of the build.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        privacy: fileURLToPath(new URL('./privacy.html', import.meta.url)),
      },
    },
  },
});
