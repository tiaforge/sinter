// For `sinter check` over the fixture pages, as in sinter-markdown.
import { defineConfig } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';

export default defineConfig({
  plugins: [sinter()],
});
