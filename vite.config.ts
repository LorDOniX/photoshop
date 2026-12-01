import { defineConfig } from 'vite';

export default defineConfig({
  // relativni cesty - build funguje v libovolne slozce (https://app.makuderovi.cz/photoshop/, npm run upload)
  base: './',
  build: {
    // editor je jedna aplikace (hlavni balik ~500 kB, gzip ~165 kB); ag-psd a workery jsou zvlast
    chunkSizeWarningLimit: 800,
  },
});
