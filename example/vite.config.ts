import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { dialkit } from 'dialkit/vite';

export default defineConfig({
  // dialkit() adds "Save changes" to the panels while the dev server runs.
  plugins: [react(), dialkit()],
});
