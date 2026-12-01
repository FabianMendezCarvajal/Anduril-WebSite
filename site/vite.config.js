import { defineConfig } from 'vite';

// Relative base so the built site works from any folder or host (Vercel, Netlify, GitHub Pages, a preview link).
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
  },
});
