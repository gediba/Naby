import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  publicDir: process.env.TAURI_ENV_PLATFORM ? false : 'public',
  server: {watch: {ignored: ['**/src-tauri/**']}},
});
