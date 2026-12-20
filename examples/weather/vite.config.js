import { defineConfig } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';

export default defineConfig({
  // relative, so the build also works under the benchmark site's /sinter/app/
  base: './',
  // strict for `npm run build` and `npm run check` (SINTER_STRICT=1, sinter check --strict), not in the dev server the
  // benchmark's e2e suite runs: there a failed load (the suite's 4xx and aborted APIs) is a runtime warning that fails
  // the page in Vite's overlay, although the page shows it in its error box. A load error is dispatched from the
  // document, which no data-sn-on-sn-error handler can reach, so the page cannot mark it handled (sinter at f4832e5)
  plugins: sinter({
    // the weather API and its geocoder
    origins: ['https://api.open-meteo.com', 'https://geocoding-api.open-meteo.com']
  })
});
