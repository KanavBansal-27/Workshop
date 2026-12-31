import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  envDir: 'src',   // .env in this folder holds the Gemini key: the interface must never read it
  server: { port: 1430, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/data/**', '**/runtime/**'] } },
});
