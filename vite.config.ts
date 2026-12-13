import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 4180, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: ['chrome120', 'safari16'], chunkSizeWarningLimit: 1500 },
});
